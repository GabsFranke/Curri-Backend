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
import { MatchingService } from '../../shared/matching/matching.service';
import { JobSearchService } from '../../shared/services/job-search.service';
import { SUGGEST_CHARGE_DESCRIPTION } from '../core/jobs-dashboard.constants';
import { DEFAULT_FEED_SORT, isFeedSort } from '../feed/dto/feed.dto';
import type { FeedSort } from '../feed/dto/feed.dto';
import { ChargeSummary, JobsBillingService } from '../jobs-billing.service';
import { JobsUserStateService } from '../jobs-user-state.service';
import {
  QueryBuilderService,
  QuerySuggestions,
  maxSuggestionsFor,
} from '../query-builder.service';
import { dedupeSearchQueries, queryKey } from '../../shared/query-dedupe.util';
import {
  BuildQueriesMode,
  BuildQueriesResponseDto,
  MAX_DRAFT_QUERIES,
  MAX_SEARCH_LOCATIONS,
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
   * `POST queries/build` (free): builds the first-time queries (see
   * {@link QueryBuilderService.buildInitialQueries}) and writes them into
   * the draft.
   *
   * - `seed`: only when the draft has no queries (and something was built).
   * - `replace`: overwrites the draft queries, keeping filters and sort.
   *
   * The draft Locations decide the languages of the AI queries.
   *
   * Either way the built AI queries that end up in the draft are marked as AI.
   */
  async build(
    userId: string,
    mode: BuildQueriesMode = 'seed',
  ): Promise<BuildQueriesResponseDto> {
    const [freeMatchUsed, settings] = await Promise.all([
      this.userState.isFreeMatchUsed(userId),
      this.prisma.jobsUserSettings.findUnique({
        where: { auth0_user_id: userId },
      }),
    ]);
    const built = await this.queryBuilder.buildInitialQueries(
      userId,
      freeMatchUsed,
      toDraftFields(settings).locations,
    );

    const row = await this.writeDraft(userId, (current) =>
      mode === 'seed' &&
      (current.queries.length > 0 || built.queries.length === 0)
        ? null
        : {
            ...current,
            queries: built.queries,
            aiQueryKeys: [
              ...current.aiQueryKeys,
              ...built.aiQueries.map(queryKey),
            ],
          },
    );
    return { built, draft: await this.toDraftDto(row) };
  }

  /**
   * `POST search-draft/suggest` (billed, D7). In order:
   *
   * 1. Under the billed-operation lock: 409 `MATCH_IN_PROGRESS` while
   *    another suggestion holds `suggest_started_at` (younger than
   *    `SUGGEST_LOCK_MS`). Otherwise claims it. Match runs do not block it:
   *    they queue, and auto-score would otherwise block "Suggest more" for
   *    minutes after every search.
   * 2. `count = min(3, 10 - queries)`, plus 3 per non-English Location
   *    language in the first term (`maxSuggestionsFor`); 0 returns the
   *    draft with no model call and no charge.
   * 3. Pre-checks the estimated cost plus what the user's queued and running
   *    paid match runs reserve (402).
   * 4. Calls the fast model. A failure is a 503 with no charge.
   * 5. Appends the suggestions to the draft and marks them as AI.
   * 6. Only then charges the actual usage, once.
   * 7. Releases `suggest_started_at` (also on any error) and returns the
   *    draft. A client that reloads mid-request finds the suggestions in
   *    `GET search-draft`.
   */
  async suggest(userId: string): Promise<SuggestQueriesResponseDto> {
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
  ): Promise<SuggestQueriesResponseDto> {
    const [profile, active] = await Promise.all([
      this.matchingService.buildUserProfile(userId),
      this.userState.activeRuns(this.prisma, userId),
    ]);
    await this.billing.assertSufficientBalance(
      userId,
      new Prisma.Decimal(
        this.billing.estimateSuggestCostCents(
          profile,
          queries,
          locations,
          count,
        ),
      )
        .plus(await this.userState.heldCents(this.prisma, userId, active))
        .toDecimalPlaces(4)
        .toNumber(),
    );

    let result: QuerySuggestions;
    try {
      result = await this.queryBuilder.suggestQueries(
        profile,
        queries,
        count,
        locations,
      );
    } catch (error) {
      this.logger.error(
        `Query suggestions failed for user ${userId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new ServiceUnavailableException(
        'Query suggestions are temporarily unavailable. Try again later.',
      );
    }

    // The draft may have changed during the model call: append to the
    // current one, skipping queries it already has.
    let appended: string[] = [];
    const row = await this.writeDraft(userId, (current) => {
      const existing = new Set(current.queries.map(queryKey));
      appended = dedupeSearchQueries(result.suggestions)
        .filter((query) => !existing.has(queryKey(query)))
        .slice(0, Math.max(0, MAX_DRAFT_QUERIES - current.queries.length));
      return {
        ...current,
        queries: [...current.queries, ...appended],
        aiQueryKeys: [...current.aiQueryKeys, ...appended.map(queryKey)],
      };
    });

    const charge = await this.billing.chargeUsage(
      userId,
      result.usage ? [result.usage] : [],
      SUGGEST_CHARGE_DESCRIPTION,
      { suggestions: appended.length },
    );
    return {
      suggestions: appended,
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
