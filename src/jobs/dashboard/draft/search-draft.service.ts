import {
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { type JobsUserSettings, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { JobSearchFiltersDto } from '../../dto/job-search-filters.dto';
import {
  jsonStringArray,
  toCountryList,
  toSearchFiltersDto,
} from '../../dto/job.mappers';
import { jobsHttpError } from '../../dto/jobs-http-errors';
import {
  MatchingService,
  type ModelProfile,
} from '../../shared/matching/matching.service';
import { sanitizeUntrustedText } from '../../shared/llm/untrusted-text.util';
import { JobSearchService } from '../../shared/services/job-search.service';
import {
  BUILD_CHARGE_DESCRIPTION,
  SUGGEST_CHARGE_DESCRIPTION,
} from '../core/jobs-dashboard.constants';
import { DEFAULT_FEED_SORT, isFeedSort } from '../feed/dto/feed.dto';
import type { FeedSort } from '../feed/dto/feed.dto';
import { ChargeSummary, JobsBillingService } from '../jobs-billing.service';
import {
  INITIAL_QUERIES_PREFERENCE,
  JobsUserStateService,
} from '../jobs-user-state.service';
import { isJsonObject } from '../json-object.util';
import {
  MAX_BUILT_QUERIES,
  QUERY_PROMPT_VERSION,
  QueryBuilderService,
  type QuerySuggestion,
  QuerySuggestions,
  dedupeQueries,
  isTooLongAiQuery,
  localLanguages,
  maxSuggestionsFor,
} from '../query-builder.service';
import { dedupeSearchQueries, queryKey } from '../../shared/query-dedupe.util';
import {
  BuildQueriesMode,
  BuildQueriesResponseDto,
  MAX_DRAFT_QUERIES,
  MAX_SEARCH_LOCATIONS,
  MAX_SUGGEST_REQUEST_LENGTH,
  PutSearchDraftRequestDto,
  SearchDraftDto,
  SuggestQueriesResponseDto,
} from './dto/draft.dto';

/** The stored fields of a search draft (or of a search copied into one). */
export interface DraftFields {
  queries: string[];
  filters: JobSearchFiltersDto;
  sort: FeedSort;
  /** Uppercase ISO country codes the queries run for. */
  locations: string[];
  /** {@link queryKey} of the queries that came from AI. */
  aiQueryKeys: string[];
  /**
   * The reason AI gave for an AI query, by {@link queryKey}: server-owned,
   * written by suggest and build, dropped with its query.
   */
  aiQueryReasons: Record<string, string>;
}

/** A saved search as it is copied into the draft. */
export interface DraftSource {
  queries: string[];
  filters: JobSearchFiltersDto | null;
  /** null keeps the current draft sort. */
  sort: FeedSort | null;
  /** Empty keeps the current draft Locations. */
  locations: string[];
  aiQueryKeys: string[];
}

/** A built or suggested list: its queries, and their reasons by {@link queryKey}. */
interface BuiltList {
  queries: string[];
  reasons: Record<string, string>;
}

/**
 * A cached build: its list, and the profile fingerprint and the Location
 * languages ({@link buildLanguages}) it was built for. It is stored with
 * the {@link QUERY_PROMPT_VERSION} it was built with.
 */
interface CachedBuild extends BuiltList {
  fingerprint: string;
  languages: string[];
}

/**
 * The non-English Location languages a build asks queries in, each once,
 * sorted: with the profile fingerprint, the key of the cached build.
 */
function buildLanguages(locations: readonly string[]): string[] {
  return [...new Set(localLanguages(locations))].sort();
}

/** The queries of suggestions and the reasons of those that have one. */
function toBuiltList(suggestions: readonly QuerySuggestion[]): BuiltList {
  return {
    queries: suggestions.map((suggestion) => suggestion.query),
    reasons: Object.fromEntries(
      suggestions.flatMap((suggestion) =>
        suggestion.reason
          ? [[queryKey(suggestion.query), suggestion.reason]]
          : [],
      ),
    ),
  };
}

/**
 * The cached build in `preferences.jobs_initial_queries`, or null when none
 * is usable: built with another prompt version or none
 * ({@link QUERY_PROMPT_VERSION}), an earlier format (no fingerprint or no
 * languages) or malformed JSON. Its queries pass the word guard of fresh
 * ones ({@link isTooLongAiQuery}): a longer one is dropped with its reason.
 */
function readCachedBuild(
  value: Prisma.JsonValue | undefined,
): CachedBuild | null {
  if (
    !isJsonObject(value) ||
    value.promptVersion !== QUERY_PROMPT_VERSION ||
    typeof value.fingerprint !== 'string' ||
    !Array.isArray(value.queries) ||
    !Array.isArray(value.languages) ||
    !value.languages.every((language) => typeof language === 'string')
  ) {
    return null;
  }
  const queries = dedupeQueries(value.queries).filter(
    (query) => !isTooLongAiQuery(query),
  );
  const keys = new Set(queries.map(queryKey));
  return {
    queries,
    reasons: Object.fromEntries(
      Object.entries(jsonStringRecord(value.reasons)).filter(([key]) =>
        keys.has(key),
      ),
    ),
    fingerprint: value.fingerprint,
    languages: value.languages,
  };
}

/** The charge of a suggest call that made no model call. */
const NO_CHARGE: ChargeSummary = {
  free: false,
  costCents: 0,
  promptTokens: 0,
  completionTokens: 0,
};

/**
 * The draft stored in a settings row; the defaults (no queries, no filters,
 * `found` sort, no Locations) when the user has no row. Malformed JSON
 * degrades to the defaults.
 */
export function toDraftFields(row: JobsUserSettings | null): DraftFields {
  return {
    queries: jsonStringArray(row?.draft_queries),
    filters: (row && toSearchFiltersDto(row.draft_filters)) ?? {},
    sort:
      row && isFeedSort(row.draft_sort) ? row.draft_sort : DEFAULT_FEED_SORT,
    locations: toCountryList(row?.draft_locations, MAX_SEARCH_LOCATIONS),
    aiQueryKeys: jsonStringArray(row?.ai_query_keys),
    aiQueryReasons: jsonStringRecord(row?.ai_query_reasons),
  };
}

/** The non-empty string entries of a stored JSON object; `{}` otherwise. */
function jsonStringRecord(
  value: Prisma.JsonValue | undefined,
): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && entry[1].length > 0,
    ),
  );
}

/**
 * The set filter fields as a plain JSON object, normalized as stored filters
 * are read ({@link toSearchFiltersDto}): unset fields and empty lists are
 * left out, so an empty list is never stored.
 */
export function toFiltersJson(
  filters: JobSearchFiltersDto,
): Prisma.InputJsonObject {
  return { ...toSearchFiltersDto({ ...filters }) };
}

/**
 * The draft as stored: queries whitespace-collapsed, deduped and capped at
 * {@link MAX_DRAFT_QUERIES}, Locations valid uppercase codes, each once, at
 * most {@link MAX_SEARCH_LOCATIONS}, AI keys deduped and limited to the
 * keys of those queries, and reasons limited to those AI keys.
 */
function normalizeDraft(draft: DraftFields): DraftFields {
  const queries = dedupeSearchQueries(draft.queries).slice(
    0,
    MAX_DRAFT_QUERIES,
  );
  const keys = new Set(queries.map(queryKey));
  const aiQueryKeys = [...new Set(draft.aiQueryKeys)].filter((key) =>
    keys.has(key),
  );
  return {
    ...draft,
    queries,
    locations: toCountryList(draft.locations, MAX_SEARCH_LOCATIONS),
    aiQueryKeys,
    aiQueryReasons: Object.fromEntries(
      aiQueryKeys.flatMap((key) =>
        draft.aiQueryReasons[key] ? [[key, draft.aiQueryReasons[key]]] : [],
      ),
    ),
  };
}

/**
 * `updated_at` of a draft write: now, but always after `created_at`. A row
 * the billed-operation lock created holds the default draft with
 * `updated_at = created_at`, which {@link SearchDraftService} reports as
 * `updatedAt: null` (never saved).
 */
function draftSavedAt(row: JobsUserSettings, now: Date = new Date()): Date {
  return now.getTime() > row.created_at.getTime()
    ? now
    : new Date(row.created_at.getTime() + 1);
}

/** Whether the row's draft was ever written (see {@link draftSavedAt}). */
function draftUpdatedAt(row: JobsUserSettings | null): string | null {
  return row && row.updated_at.getTime() > row.created_at.getTime()
    ? row.updated_at.toISOString()
    : null;
}

/**
 * The server-side search draft (D7, contract 3.4): the queries, filters,
 * sort and Locations the next search run uses, with the keys of the queries
 * that came from AI and the reason AI gave for each.
 *
 * Every draft write (PUT, suggest, build, applying a saved search) runs under
 * the per-user settings row lock
 * ({@link JobsUserStateService.withBilledOperationLock}), so a read and the
 * write that depends on it never interleave with another writer. Reads never
 * write, and never call a provider.
 */
@Injectable()
export class SearchDraftService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userState: JobsUserStateService,
    private readonly billing: JobsBillingService,
    private readonly queryBuilder: QueryBuilderService,
    private readonly matchingService: MatchingService,
    private readonly jobSearch: JobSearchService,
    private readonly logger: LoggerService,
  ) {}

  /** `GET search-draft`: the draft, or the defaults when none was saved. */
  async get(userId: string): Promise<SearchDraftDto> {
    const row = await this.prisma.jobsUserSettings.findUnique({
      where: { auth0_user_id: userId },
    });
    return this.toDraftDto(row);
  }

  /**
   * `PUT search-draft`: replaces the draft (last write wins). Absent filters
   * mean none; an absent sort or absent `locations` keeps the current one.
   * `aiQueryKeys` keeps only the previous keys of queries still in the
   * draft, so a client can drop AI keys but never add one, and
   * `aiQueryReasons` only the reasons of those keys (the client never sends
   * them).
   */
  async put(
    userId: string,
    request: PutSearchDraftRequestDto,
  ): Promise<SearchDraftDto> {
    const row = await this.writeDraft(userId, (current) => ({
      queries: request.queries,
      filters: request.filters ?? {},
      sort: request.sort ?? current.sort,
      locations: request.locations ?? current.locations,
      aiQueryKeys: current.aiQueryKeys,
      aiQueryReasons: current.aiQueryReasons,
    }));
    return this.toDraftDto(row);
  }

  /**
   * Copies a saved search into the draft, AI keys included; reasons go
   * (saved searches store none). A search with no stored sort keeps the
   * current draft sort, and one with no Locations (saved before Locations
   * existed) keeps the current draft Locations.
   */
  async applySearch(
    userId: string,
    search: DraftSource,
  ): Promise<SearchDraftDto> {
    const row = await this.writeDraft(userId, (current) => ({
      queries: search.queries,
      filters: search.filters ?? {},
      sort: search.sort ?? current.sort,
      locations:
        search.locations.length > 0 ? search.locations : current.locations,
      aiQueryKeys: search.aiQueryKeys,
      aiQueryReasons: {},
    }));
    return this.toDraftDto(row);
  }

  /**
   * `POST queries/build`: the AI builds the starter list from the whole
   * profile and writes it into the draft.
   *
   * 1. The cached list of the current prompt, profile and Location
   *    languages (`preferences.jobs_initial_queries`, keyed by
   *    {@link QUERY_PROMPT_VERSION}, the profile fingerprint the scores use
   *    and the sorted non-English Location languages; its queries pass the
   *    word guard again) is returned with no call and no charge. A cached
   *    empty list counts only while the user has free scores left: a paid
   *    build
   *    calls again, so a user can always pay to retry.
   * 2. Without anything to build from (no experience, skills or about-me
   *    text), or for a `seed` into a draft that has queries: no call, and
   *    an empty list for the first.
   * 3. Otherwise one fast-model call for up to {@link MAX_BUILT_QUERIES}
   *    job titles (local-language ones after the English ones, as
   *    suggest), each with a reason,
   *    holding the suggest lock (`suggest_started_at`: 409
   *    `MATCH_IN_PROGRESS` while a suggestion or another build runs):
   *    - free while the user has free scores left (its tokens are logged,
   *      not billed);
   *    - once they are all used, paid: the balance pre-check of suggest (402), and the
   *      actual usage charged once, after the draft is written.
   *    A failed call is a 503: nothing is charged, cached or written. The
   *    list is cached with the prompt version, the fingerprint and the
   *    languages: a free one
   *    even when empty (so an empty free build is not repeated for free), a
   *    paid one only with queries.
   *
   * `seed` writes the list only into a draft with no queries; `replace`
   * overwrites the queries, keeping filters, sort and Locations. An empty
   * list writes nothing. The written queries are marked as AI, with their
   * reasons. `charge` is null when nothing was charged.
   */
  async build(
    userId: string,
    mode: BuildQueriesMode = 'seed',
  ): Promise<BuildQueriesResponseDto> {
    const [profile, freeScoresLeft, preferences, settings] = await Promise.all([
      this.matchingService.readProfile(userId),
      this.userState.freeScoresLeft(userId),
      this.userState.getPreferences(userId),
      this.prisma.jobsUserSettings.findUnique({
        where: { auth0_user_id: userId },
      }),
    ]);
    // Free while the user has free scores left, paid once they are all used.
    const paid = freeScoresLeft === 0;
    const cached = readCachedBuild(preferences[INITIAL_QUERIES_PREFERENCE]);
    if (
      cached &&
      cached.fingerprint === profile.fingerprint &&
      cached.languages.join(',') ===
        buildLanguages(toDraftFields(settings).locations).join(',') &&
      (cached.queries.length > 0 || !paid)
    ) {
      return this.writeBuilt(userId, mode, cached);
    }
    if (
      !profile.hasSearchSignal ||
      (mode === 'seed' && toDraftFields(settings).queries.length > 0)
    ) {
      return this.writeBuilt(userId, mode, { queries: [], reasons: {} });
    }

    const startedAt = new Date();
    const locations = await this.userState.withBilledOperationLock(
      userId,
      async (tx) => {
        const row = await tx.jobsUserSettings.findUniqueOrThrow({
          where: { auth0_user_id: userId },
        });
        if (this.userState.suggestionInFlight(row, startedAt)) {
          throw jobsHttpError(
            'MATCH_IN_PROGRESS',
            HttpStatus.CONFLICT,
            'A query suggestion or build is already running for this account. Wait for it to finish.',
            undefined,
            { variant: 'build' },
          );
        }
        // Not a draft change, so updated_at is kept.
        await tx.jobsUserSettings.update({
          where: { auth0_user_id: userId },
          data: { suggest_started_at: startedAt, updated_at: row.updated_at },
        });
        return toDraftFields(row).locations;
      },
    );

    try {
      return await this.runBuild(userId, mode, profile, paid, locations);
    } finally {
      await this.releaseSuggestion(userId, startedAt);
    }
  }

  /** Step 3 of {@link build}, while holding `suggest_started_at`. */
  private async runBuild(
    userId: string,
    mode: BuildQueriesMode,
    profile: ModelProfile,
    paid: boolean,
    locations: string[],
  ): Promise<BuildQueriesResponseDto> {
    if (paid) {
      await this.assertCanPay(
        userId,
        this.billing.estimateSuggestCostCents(
          profile.input,
          [],
          locations,
          MAX_BUILT_QUERIES,
        ),
      );
    }

    let result: QuerySuggestions;
    try {
      result = await this.queryBuilder.suggestQueries(
        profile.input,
        [],
        MAX_BUILT_QUERIES,
        locations,
      );
    } catch (error) {
      this.logger.error(
        `Building queries failed for user ${userId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new ServiceUnavailableException({
        message: 'Could not build searches from your profile. Try again later.',
        code: 'SEARCH_BUILD_UNAVAILABLE',
      });
    }

    const built = toBuiltList(result.suggestions);
    if (built.queries.length > 0 || !paid) {
      await this.cacheBuild(userId, built, {
        fingerprint: profile.fingerprint,
        languages: buildLanguages(locations),
      });
    }
    const response = await this.writeBuilt(userId, mode, built);

    if (!paid) {
      if (result.usage) {
        this.logger.log(
          `Free query build for user ${userId}: ${result.usage.promptTokens} prompt + ${result.usage.completionTokens} completion tokens (${result.usage.model}), not billed`,
        );
      }
      return response;
    }
    const charge = await this.billing.chargeUsage(
      userId,
      result.usage ? [result.usage] : [],
      BUILD_CHARGE_DESCRIPTION,
      { queries: built.queries.length },
    );
    return { ...response, charge };
  }

  /**
   * Writes a built list into the draft (see {@link build}) and answers it,
   * with no charge.
   */
  private async writeBuilt(
    userId: string,
    mode: BuildQueriesMode,
    built: BuiltList,
  ): Promise<BuildQueriesResponseDto> {
    const keys = built.queries.map(queryKey);
    const row = await this.writeDraft(userId, (current) => {
      if (
        built.queries.length === 0 ||
        (mode === 'seed' && current.queries.length > 0)
      ) {
        return null;
      }
      // The reasons of the built queries replace any older ones.
      const reasons = { ...current.aiQueryReasons };
      for (const key of keys) {
        delete reasons[key];
      }
      return {
        ...current,
        queries: built.queries,
        aiQueryKeys: [...current.aiQueryKeys, ...keys],
        aiQueryReasons: { ...reasons, ...built.reasons },
      };
    });
    return {
      built: { queries: built.queries, aiQueries: built.queries },
      charge: null,
      draft: await this.toDraftDto(row),
    };
  }

  /**
   * Caches a built list for the profile and Location languages it was built
   * for; a failure is logged.
   */
  private async cacheBuild(
    userId: string,
    built: BuiltList,
    key: Pick<CachedBuild, 'fingerprint' | 'languages'>,
  ): Promise<void> {
    try {
      await this.userState.setPreference(userId, INITIAL_QUERIES_PREFERENCE, {
        queries: built.queries,
        reasons: built.reasons,
        promptVersion: QUERY_PROMPT_VERSION,
        fingerprint: key.fingerprint,
        languages: key.languages,
        builtAt: new Date().toISOString(),
      });
    } catch (error) {
      this.logger.error(
        `Could not cache the built queries of user ${userId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  /**
   * 402 unless the balance covers `estimateCents` plus what the user's
   * queued and running paid match runs, and the ended ones not charged yet,
   * reserve.
   */
  private async assertCanPay(
    userId: string,
    estimateCents: number,
  ): Promise<void> {
    const active = await this.userState.activeRuns(this.prisma, userId);
    await this.billing.assertSufficientBalance(
      userId,
      new Prisma.Decimal(estimateCents)
        .plus(await this.userState.heldCents(this.prisma, userId, active))
        .toDecimalPlaces(4)
        .toNumber(),
    );
  }

  /**
   * `POST search-draft/suggest` (billed, D7). In order:
   *
   * 1. Under the billed-operation lock: 409 `MATCH_IN_PROGRESS` while
   *    another suggestion or a build holds `suggest_started_at` (younger
   *    than `SUGGEST_LOCK_MS`). Otherwise claims it. Match runs do not
   *    block it: they queue, and auto-score would otherwise block "Suggest
   *    more" for minutes after every search.
   * 2. `count = min(3, 10 - queries)`, plus 1 per non-English Location
   *    language in the first term (`maxSuggestionsFor`); 0 returns the
   *    draft with no model call and no charge.
   * 3. With nothing to suggest from (no `request`, no searches in the draft
   *    and nothing to build searches from in the profile,
   *    `hasSearchSignal`): 422 `PROFILE_EMPTY`, no call, no charge. Then
   *    pre-checks the estimated cost plus what the user's
   *    queued and running paid match runs reserve (402).
   * 4. Calls the fast model with the whole profile and the `request` (what
   *    the user says they are looking for), when there is one. A failure
   *    is a 503 with no charge.
   * 5. Appends the suggestions to the draft and marks them as AI, with
   *    their reasons.
   * 6. Only then charges the actual usage, once.
   * 7. Releases `suggest_started_at` (also on any error) and returns the
   *    draft. A client that reloads mid-request finds the suggestions in
   *    `GET search-draft`.
   */
  async suggest(
    userId: string,
    request = '',
  ): Promise<SuggestQueriesResponseDto> {
    const wanted = sanitizeUntrustedText(request, MAX_SUGGEST_REQUEST_LENGTH);
    const startedAt = new Date();
    const claim = await this.userState.withBilledOperationLock(
      userId,
      async (tx) => {
        const row = await tx.jobsUserSettings.findUniqueOrThrow({
          where: { auth0_user_id: userId },
        });
        if (this.userState.suggestionInFlight(row, startedAt)) {
          throw jobsHttpError(
            'MATCH_IN_PROGRESS',
            HttpStatus.CONFLICT,
            'A query suggestion is already running for this account. Wait for it to finish.',
            undefined,
            { variant: 'suggest' },
          );
        }

        const { queries, locations } = toDraftFields(row);
        const count = Math.min(
          maxSuggestionsFor(locations),
          MAX_DRAFT_QUERIES - queries.length,
        );
        if (count > 0) {
          // Not a draft change, so updated_at is kept.
          await tx.jobsUserSettings.update({
            where: { auth0_user_id: userId },
            data: { suggest_started_at: startedAt, updated_at: row.updated_at },
          });
        }
        return { row, queries, count, locations };
      },
    );

    if (claim.count <= 0) {
      return {
        suggestions: [],
        charge: { ...NO_CHARGE },
        draft: await this.toDraftDto(claim.row),
      };
    }

    try {
      return await this.runSuggestion(
        userId,
        claim.queries,
        claim.count,
        claim.locations,
        wanted,
      );
    } finally {
      await this.releaseSuggestion(userId, startedAt);
    }
  }

  /** Steps 3 to 6 of {@link suggest}, while holding `suggest_started_at`. */
  private async runSuggestion(
    userId: string,
    queries: string[],
    count: number,
    locations: string[],
    request: string,
  ): Promise<SuggestQueriesResponseDto> {
    const profile = await this.matchingService.readProfile(userId);
    if (!request && queries.length === 0 && !profile.hasSearchSignal) {
      throw jobsHttpError(
        'PROFILE_EMPTY',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Describe what you are looking for, or add your experience to your profile first.',
        undefined,
        { variant: 'suggest' },
      );
    }
    await this.assertCanPay(
      userId,
      this.billing.estimateSuggestCostCents(
        profile.input,
        queries,
        locations,
        count,
        request,
      ),
    );

    let result: QuerySuggestions;
    try {
      result = await this.queryBuilder.suggestQueries(
        profile.input,
        queries,
        count,
        locations,
        new Date(),
        request,
      );
    } catch (error) {
      this.logger.error(
        `Query suggestions failed for user ${userId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new ServiceUnavailableException({
        message:
          'Query suggestions are temporarily unavailable. Try again later.',
        code: 'QUERY_SUGGESTIONS_UNAVAILABLE',
      });
    }

    // The draft may have changed during the model call: append to the
    // current one, skipping queries it already has.
    let appended: BuiltList = { queries: [], reasons: {} };
    const row = await this.writeDraft(userId, (current) => {
      const existing = new Set(current.queries.map(queryKey));
      appended = toBuiltList(
        result.suggestions
          .filter((suggestion) => !existing.has(queryKey(suggestion.query)))
          .slice(0, Math.max(0, MAX_DRAFT_QUERIES - current.queries.length)),
      );
      return {
        ...current,
        queries: [...current.queries, ...appended.queries],
        aiQueryKeys: [
          ...current.aiQueryKeys,
          ...appended.queries.map(queryKey),
        ],
        aiQueryReasons: { ...current.aiQueryReasons, ...appended.reasons },
      };
    });

    const charge = await this.billing.chargeUsage(
      userId,
      result.usage ? [result.usage] : [],
      SUGGEST_CHARGE_DESCRIPTION,
      { suggestions: appended.queries.length },
    );
    return {
      suggestions: appended.queries,
      charge,
      draft: await this.toDraftDto(row),
    };
  }

  /**
   * Clears this suggestion's `suggest_started_at`, unless its lease expired
   * and another suggestion took it over. Not a draft change, so `updated_at`
   * is kept. A failure is logged and not thrown: the lease expires on its own.
   */
  private async releaseSuggestion(
    userId: string,
    startedAt: Date,
  ): Promise<void> {
    try {
      await this.userState.withBilledOperationLock(userId, async (tx) => {
        const row = await tx.jobsUserSettings.findUniqueOrThrow({
          where: { auth0_user_id: userId },
        });
        if (row.suggest_started_at?.getTime() === startedAt.getTime()) {
          await tx.jobsUserSettings.update({
            where: { auth0_user_id: userId },
            data: { suggest_started_at: null, updated_at: row.updated_at },
          });
        }
      });
    } catch (error) {
      this.logger.error(
        `Could not release the query suggestion lock of user ${userId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  /**
   * Writes `next(current draft)`, normalized (see {@link normalizeDraft}),
   * under the settings row lock. `next` returning `null` writes nothing.
   *
   * @returns the settings row after the write
   */
  private async writeDraft(
    userId: string,
    next: (current: DraftFields) => DraftFields | null,
  ): Promise<JobsUserSettings> {
    return this.userState.withBilledOperationLock(userId, async (tx) => {
      const row = await tx.jobsUserSettings.findUniqueOrThrow({
        where: { auth0_user_id: userId },
      });
      const draft = next(toDraftFields(row));
      if (!draft) {
        return row;
      }
      const stored = normalizeDraft(draft);
      return tx.jobsUserSettings.update({
        where: { auth0_user_id: userId },
        data: {
          draft_queries: stored.queries,
          draft_filters: toFiltersJson(stored.filters),
          draft_sort: stored.sort,
          draft_locations: stored.locations,
          ai_query_keys: stored.aiQueryKeys,
          ai_query_reasons: stored.aiQueryReasons,
          updated_at: draftSavedAt(row),
        },
      });
    });
  }

  /** Wire `SearchDraft`, with the provider requests a run would make now. */
  private async toDraftDto(
    row: JobsUserSettings | null,
  ): Promise<SearchDraftDto> {
    const draft = toDraftFields(row);
    return {
      ...draft,
      updatedAt: draftUpdatedAt(row),
      // Reveals recent identical searches by other users: an accepted risk,
      // see JobSearchService.countProviderMisses.
      // A run is started from the app, so it has an end user.
      providerRequests: await this.jobSearch.countProviderMisses(
        draft.queries,
        draft.filters,
        false,
        draft.locations,
        { hasClient: true },
      ),
    };
  }
}
