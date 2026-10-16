import { Injectable } from '@nestjs/common';
import type { JobPosting, UserJobState } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import {
  postingToJobListingDto,
  stateMatchToDto,
  toJobStateDto,
} from '../../dto/job.mappers';
import { jobNotFoundError } from '../../dto/jobs-http-errors';
import type { ProviderListingTerms } from '../../interfaces/job-provider.interface';
import {
  JobCacheService,
  KEYWORD_FALLBACK_MODEL,
} from '../../shared/cache/job-cache.service';
import { isCountryCode } from '../../shared/countries/countries.util';
import { boardSeenAt, postingSeenAt } from '../../shared/postings/posting-seen';
import { ProviderRegistry } from '../../shared/providers/provider-registry';
import type { CachedJobRequirements } from '../../shared/types/job-requirements.types';
import {
  contentHashForUser,
  isScorable,
} from '../core/custom-description.util';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import {
  type ActiveMatchRun,
  JobsUserStateService,
  pendingPostings,
} from '../jobs-user-state.service';
import {
  EMPLOYMENT_TYPES,
  MATCH_TIERS,
} from '../../dto/job-search-filters.dto';
import { SENIORITIES } from '../../types/job-search.types';
import {
  FeedFacetsResponseDto,
  FeedFacetValueDto,
  FeedItemDto,
  FeedQueryDto,
  FeedResponseDto,
  FeedScoringState,
  FeedStackDto,
  FeedView,
  JobRequirementsDto,
  MAX_FACET_VALUES,
  PostingDetailResponseDto,
  STACK_HELD_ITEMS,
} from './dto/feed.dto';
import {
  feedCountWheres,
  type FeedQuery,
  feedStackKey,
  feedViewWhere,
  isNewState,
  isStalePosting,
  scoreOutdatedReason,
  newCountWhere,
} from './feed-query.builder';
import { JobsStatusService } from './jobs-status.service';

/** A `user_job_states` row with its posting. */
export type FeedRow = UserJobState & { posting: JobPosting };

/** The state and posting columns {@link toFeedFacets} reads. */
export type FacetRow = Pick<UserJobState, 'match_tier'> & {
  posting: Pick<
    JobPosting,
    | 'is_remote'
    | 'employment_type'
    | 'seniority'
    | 'salary_min'
    | 'salary_max'
    | 'company'
    | 'location'
    | 'country'
    | 'location_restrictions'
    | 'remote_scope'
  >;
};

/** The columns {@link stackFeedRows} reads. */
export type StackRow = Pick<UserJobState, 'posting_id'> & {
  posting: Pick<JobPosting, 'company'>;
};

/** One company's rows of the feed (see {@link stackFeedRows}). */
export interface FeedStack {
  /** {@link feedStackKey} of its rows. */
  key: string;
  /** The first row's company, as posted. */
  company: string;
  /** Every row of the stack, in feed order. */
  postingIds: string[];
}

/** The rows of one feed page as read, and its paging. */
interface FeedPage {
  rows: FeedRow[];
  /** Rows matching view and filters. */
  total: number;
  hasMore: boolean;
  /** Stacked only: the page's stacks. */
  stacks?: FeedStackDto[];
  /** Stacked only: every matching stack. */
  stackTotal?: number;
}

/**
 * Feed rows, in feed order, grouped by {@link feedStackKey}: a stack sits
 * where its first row appears (its best job under the sort) and keeps its
 * rows in order.
 */
export function stackFeedRows(rows: readonly StackRow[]): FeedStack[] {
  const stacks = new Map<string, FeedStack>();
  for (const row of rows) {
    const key = feedStackKey(row.posting_id, row.posting.company);
    const stack = stacks.get(key);
    if (stack) {
      stack.postingIds.push(row.posting_id);
    } else {
      stacks.set(key, {
        key,
        company: row.posting.company,
        postingIds: [row.posting_id],
      });
    }
  }
  return [...stacks.values()];
}

/** Locations the facets leave out (compared trimmed and lowercased). */
const UNINFORMATIVE_LOCATIONS = new Set([
  '',
  'remote',
  'location not specified',
]);

/** A feed item's place in the user's match runs (see {@link feedScoring}). */
export interface FeedScoring {
  scoring: FeedScoringState;
  runId: string;
}

/** The active-run columns {@link feedScoring} reads. */
export type ScoringRun = Pick<
  ActiveMatchRun,
  'id' | 'status' | 'posting_ids' | 'skipped' | 'started_at'
>;

/**
 * Each posting's place in the user's queued and running match runs: in a
 * queued run, `queued`; in the running run that has not skipped it,
 * `scoring` until it is scored (`match_scored_at` not before the run's
 * `started_at`: scores are written job by job). Postings in no active run
 * are absent (null on the wire). Derived from at most 20 small rows on
 * every read, so it always agrees with recovery; nothing per posting is
 * stored.
 */
export function feedScoring(
  runs: readonly ScoringRun[],
  rows: ReadonlyArray<Pick<UserJobState, 'posting_id' | 'match_scored_at'>>,
): Map<string, FeedScoring> {
  const pending = pendingPostings(runs);
  const scoring = new Map<string, FeedScoring>();
  for (const row of rows) {
    const run = pending.get(row.posting_id);
    if (!run) {
      continue;
    }
    if (run.status === 'queued') {
      scoring.set(row.posting_id, { scoring: 'queued', runId: run.id });
    } else if (
      row.match_scored_at === null ||
      run.started_at === null ||
      row.match_scored_at.getTime() < run.started_at.getTime()
    ) {
      scoring.set(row.posting_id, { scoring: 'scoring', runId: run.id });
    }
  }
  return scoring;
}

/**
 * The skill chips of a requirements cache entry: null for none, or for a
 * keyword fallback (not an extraction the scoring would reuse).
 */
export function toJobRequirementsDto(
  entry: CachedJobRequirements | undefined,
): JobRequirementsDto | null {
  if (!entry || entry.requirements.modelUsed === KEYWORD_FALLBACK_MODEL) {
    return null;
  }
  const requirements = entry.requirements;
  return {
    mustHaveSkills: [...requirements.mustHaveSkills],
    niceToHaveSkills: [...requirements.niceToHaveSkills],
    minYearsExperience: requirements.minYearsExperience,
    seniority: requirements.seniorityLevel,
  };
}

/** Per-request inputs of {@link toFeedItem}. */
export interface FeedItemContext {
  now: Date;
  /** `started_at` of the latest completed or partial run, null when none. */
  latestRunStartedAt: Date | null;
  /** The user's current profile fingerprint. */
  fingerprint: string;
  /** Ids among the rows' `tailored_cv_id` that are still CVs of the user. */
  existingCvIds: ReadonlySet<string>;
  /** true = description snippet (feed), false = full text (detail). */
  snippet: boolean;
  /** Listing terms of a posting source (`ProviderRegistry.getListingTerms`). */
  listingTerms: (source: string) => ProviderListingTerms;
  /** Fresh requirements cache entries by content hash. */
  requirements: ReadonlyMap<string, CachedJobRequirements>;
  /** Postings in the user's active match runs ({@link feedScoring}). */
  scoring: ReadonlyMap<string, FeedScoring>;
  /** The newest read of a board listing each posting ({@link boardSeenAt}). */
  boardSeenAt: ReadonlyMap<string, Date>;
}

/**
 * Reads the user's feed and posting detail (contract 3.3/3.4). Database reads
 * only: no provider or model call (D3). Each item carries its skill chips
 * (the requirements cache entry of the text that is, or will be, scored)
 * and its place in the user's match runs.
 */
@Injectable()
export class JobFeedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fingerprints: ProfileFingerprintService,
    private readonly status: JobsStatusService,
    private readonly providers: ProviderRegistry,
    private readonly feedWhere: FeedWhereResolver,
    private readonly jobCache: JobCacheService,
    private readonly userState: JobsUserStateService,
  ) {}

  /**
   * `GET feed`: one page of the view, filtered and sorted in SQL, with the
   * badge counts (independent of view and filters). A page past the end
   * returns no items and `hasMore: false`.
   *
   * The query comes from {@link FeedWhereResolver}, which first resolves
   * the free-text filters and converts the salary minimum to annual USD:
   * 400 `UNKNOWN_CURRENCY` for a currency with no exchange rate.
   *
   * In view `all`, `stackKey` reads one stack flat
   * ({@link readStackKeyPage}); otherwise `stack` without a `companies`
   * filter pages over company stacks ({@link readStackedPage}). Any other
   * request is the flat page.
   */
  async getFeed(userId: string, query: FeedQueryDto): Promise<FeedResponseDto> {
    const now = new Date();
    const feed = await this.feedWhere.resolve(userId, query, now);
    const counts = feedCountWheres(userId);
    const all = (query.view ?? 'all') === 'all';

    const [read, saved, applied, hidden, latestRun, fingerprint] =
      await Promise.all([
        all && query.stackKey !== undefined
          ? this.readStackKeyPage(userId, feed, query.stackKey)
          : all && query.stack === true && !query.companies?.length
            ? this.readStackedPage(userId, feed)
            : this.readFlatPage(feed),
        this.prisma.userJobState.count({ where: counts.saved }),
        this.prisma.userJobState.count({ where: counts.applied }),
        this.prisma.userJobState.count({ where: counts.hidden }),
        this.status.latestCompletedRun(userId),
        this.fingerprints.compute(userId),
      ]);

    const { rows } = read;
    const latestRunStartedAt = latestRun?.started_at ?? null;
    const [newCount, existingCvIds, requirements, scoring, boardSeen] =
      await Promise.all([
        latestRunStartedAt
          ? this.prisma.userJobState.count({
              where: newCountWhere(userId, latestRunStartedAt),
            })
          : 0,
        this.existingCvIds(userId, rows),
        this.requirementsOf(rows),
        this.scoringOf(userId, rows),
        boardSeenAt(
          this.prisma,
          rows.map((row) => row.posting_id),
        ),
      ]);

    const context: FeedItemContext = {
      now,
      latestRunStartedAt,
      fingerprint,
      existingCvIds,
      snippet: true,
      listingTerms: (source) => this.providers.getListingTerms(source),
      requirements,
      scoring,
      boardSeenAt: boardSeen,
    };
    return {
      items: rows.map((row) => toFeedItem(row, context)),
      total: read.total,
      page: feed.page,
      limit: feed.limit,
      hasMore: read.hasMore,
      ...(read.stacks
        ? { stacks: read.stacks, stackTotal: read.stackTotal }
        : {}),
      counts: { new: newCount, saved, applied, hidden },
    };
  }

  /** One page of rows, with a `count` of the matching rows. */
  private async readFlatPage(feed: FeedQuery): Promise<FeedPage> {
    const [rows, total] = await Promise.all([
      this.prisma.userJobState.findMany({
        where: feed.where,
        orderBy: feed.orderBy,
        skip: feed.skip,
        take: feed.take,
        include: { posting: true },
      }),
      this.prisma.userJobState.count({ where: feed.where }),
    ]);
    return { rows, total, hasMore: feed.skip + rows.length < total };
  }

  /**
   * One page of company stacks ({@link stackFeedRows} over every matching
   * row, read with its company only): `skip` and `take` count stacks, and
   * the first {@link STACK_HELD_ITEMS} jobs of each are read in full.
   * `total` is the rows read, so no `count` is made. A stack whose held
   * rows are all gone by the full read (a prune in between) is left out of
   * the page; `total`, `stackTotal` and `hasMore` stay as first read, so
   * the next page starts where this one ends.
   */
  private async readStackedPage(
    userId: string,
    feed: FeedQuery,
  ): Promise<FeedPage> {
    const stacks = stackFeedRows(await this.readStackRows(feed));
    const page = stacks
      .slice(feed.skip, feed.skip + feed.take)
      .map((stack) => ({
        ...stack,
        held: stack.postingIds.slice(0, STACK_HELD_ITEMS),
      }));
    const rows = await this.readRows(
      userId,
      page.flatMap((stack) => stack.held),
    );
    const loaded = new Set(rows.map((row) => row.posting_id));
    return {
      rows,
      total: stacks.reduce((sum, stack) => sum + stack.postingIds.length, 0),
      hasMore: feed.skip + page.length < stacks.length,
      stacks: page.flatMap((stack) => {
        const postingIds = stack.held.filter((id) => loaded.has(id));
        return postingIds.length === 0
          ? []
          : [
              {
                key: stack.key,
                company: stack.company,
                total: stack.postingIds.length,
                postingIds,
              },
            ];
      }),
      stackTotal: stacks.length,
    };
  }

  /**
   * One page of the matching rows whose {@link feedStackKey} is
   * `stackKey`, in feed order; `skip` and `take` count those rows.
   */
  private async readStackKeyPage(
    userId: string,
    feed: FeedQuery,
    stackKey: string,
  ): Promise<FeedPage> {
    const ids = (await this.readStackRows(feed))
      .filter(
        (row) => feedStackKey(row.posting_id, row.posting.company) === stackKey,
      )
      .map((row) => row.posting_id);
    const pageIds = ids.slice(feed.skip, feed.skip + feed.take);
    return {
      rows: await this.readRows(userId, pageIds),
      total: ids.length,
      hasMore: feed.skip + pageIds.length < ids.length,
    };
  }

  /** Every row of the feed query in order, with only its company. */
  private readStackRows(feed: FeedQuery): Promise<StackRow[]> {
    return this.prisma.userJobState.findMany({
      where: feed.where,
      orderBy: feed.orderBy,
      select: { posting_id: true, posting: { select: { company: true } } },
    });
  }

  /** The user's rows of `postingIds` with their postings, in that order. */
  private async readRows(
    userId: string,
    postingIds: string[],
  ): Promise<FeedRow[]> {
    if (postingIds.length === 0) {
      return [];
    }
    const rows = await this.prisma.userJobState.findMany({
      where: { auth0_user_id: userId, posting_id: { in: postingIds } },
      include: { posting: true },
    });
    const byId = new Map(rows.map((row) => [row.posting_id, row]));
    return postingIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
  }

  /**
   * `GET feed/facets`: value counts over every row of `view` (only the view
   * condition: no filters, no date rule), for the filter dialog. One read of
   * the view's rows; feeds are capped near 2000 rows per user.
   */
  async getFacets(
    userId: string,
    view: FeedView = 'all',
  ): Promise<FeedFacetsResponseDto> {
    const rows = await this.prisma.userJobState.findMany({
      where: feedViewWhere(userId, view),
      select: {
        match_tier: true,
        posting: {
          select: {
            is_remote: true,
            employment_type: true,
            seniority: true,
            salary_min: true,
            salary_max: true,
            company: true,
            location: true,
            country: true,
            location_restrictions: true,
            remote_scope: true,
          },
        },
      },
    });
    return toFeedFacets(rows);
  }

  /**
   * `GET postings/:postingId`: one posting of the user's feed with the full
   * description, and the description the user pasted for it (null when
   * none). 404 `JOB_NOT_FOUND` when the user has no state row for it.
   * Reading does not mark it seen (`POST postings/:postingId/seen` does).
   */
  async getDetail(
    userId: string,
    postingId: string,
  ): Promise<PostingDetailResponseDto> {
    const now = new Date();
    const [row, latestRun, fingerprint] = await Promise.all([
      this.prisma.userJobState.findUnique({
        where: {
          auth0_user_id_posting_id: {
            auth0_user_id: userId,
            posting_id: postingId,
          },
        },
        include: { posting: true },
      }),
      this.status.latestCompletedRun(userId),
      this.fingerprints.compute(userId),
    ]);
    if (!row) {
      throw jobNotFoundError();
    }

    const [existingCvIds, requirements, scoring, boardSeen] = await Promise.all(
      [
        this.existingCvIds(userId, [row]),
        this.requirementsOf([row]),
        this.scoringOf(userId, [row]),
        boardSeenAt(this.prisma, [row.posting_id]),
      ],
    );
    return {
      item: toFeedItem(row, {
        now,
        latestRunStartedAt: latestRun?.started_at ?? null,
        fingerprint,
        existingCvIds,
        snippet: false,
        listingTerms: (source) => this.providers.getListingTerms(source),
        requirements,
        scoring,
        boardSeenAt: boardSeen,
      }),
      customDescription: row.custom_description,
    };
  }

  /**
   * The fresh requirements cache entries of the rows (one query by the
   * unique job hash): under the content hash of the text that is, or will
   * be, scored, so a pasted description has its own.
   */
  private requirementsOf(
    rows: FeedRow[],
  ): Promise<Map<string, CachedJobRequirements>> {
    return this.jobCache.getByHashes(
      rows.map((row) =>
        contentHashForUser(row.posting, row.custom_description),
      ),
    );
  }

  /** {@link feedScoring} over the user's active runs (one indexed read). */
  private async scoringOf(
    userId: string,
    rows: FeedRow[],
  ): Promise<Map<string, FeedScoring>> {
    if (rows.length === 0) {
      return new Map();
    }
    return feedScoring(
      await this.userState.activeRuns(this.prisma, userId),
      rows,
    );
  }

  /** The rows' `tailored_cv_id` values that still name a CV of the user. */
  private async existingCvIds(
    userId: string,
    rows: Array<Pick<UserJobState, 'tailored_cv_id'>>,
  ): Promise<Set<string>> {
    const ids = [
      ...new Set(
        rows
          .map((row) => row.tailored_cv_id)
          .filter((id): id is string => id !== null),
      ),
    ];
    if (ids.length === 0) {
      return new Set();
    }
    const cvs = await this.prisma.cvMetadata.findMany({
      where: { id: { in: ids }, auth0_user_id: userId },
      select: { id: true },
    });
    return new Set(cvs.map((cv) => cv.id));
  }
}

/**
 * Facet counts of a view's rows (filters contract 2.5). Every employment
 * type, seniority and match tier key is present (0 allowed): an
 * unclassified posting counts as `mid`, a row without a stored tier as
 * `unscored`, and an unknown employment type in none. `companies` and
 * `locations` are the top {@link MAX_FACET_VALUES} values by count desc,
 * then value asc; a blank company and a blank, "Remote" or "Location not
 * specified" location are left out.
 *
 * Reach (location contract 1.6): `countries` counts, per valid ISO code,
 * the remote postings restricted to it plus the on-site postings in it (top
 * {@link MAX_FACET_VALUES} likewise); `worldwide` and `reachUnknown` count
 * the remote postings of those scopes.
 */
export function toFeedFacets(rows: FacetRow[]): FeedFacetsResponseDto {
  const facets: Omit<
    FeedFacetsResponseDto,
    'companies' | 'locations' | 'countries'
  > = {
    total: rows.length,
    workplace: { remote: 0, onsite: 0 },
    employmentTypes: { FULLTIME: 0, PARTTIME: 0, CONTRACTOR: 0, INTERN: 0 },
    seniorities: {
      intern: 0,
      entry: 0,
      mid: 0,
      senior: 0,
      lead: 0,
      director: 0,
    },
    withSalary: 0,
    matchTiers: { strong: 0, moderate: 0, weak: 0, unscored: 0 },
    worldwide: 0,
    reachUnknown: 0,
  };
  const companies = new Map<string, number>();
  const locations = new Map<string, number>();
  const countries = new Map<string, number>();
  const countCountry = (code: string | null): void => {
    if (isCountryCode(code)) {
      countries.set(code, (countries.get(code) ?? 0) + 1);
    }
  };

  for (const { match_tier: tier, posting } of rows) {
    facets.workplace[posting.is_remote ? 'remote' : 'onsite'] += 1;
    const type = EMPLOYMENT_TYPES.find(
      (known) => known === posting.employment_type,
    );
    if (type) {
      facets.employmentTypes[type] += 1;
    }
    const seniority =
      SENIORITIES.find((known) => known === posting.seniority) ?? 'mid';
    facets.seniorities[seniority] += 1;
    if (posting.salary_min !== null || posting.salary_max !== null) {
      facets.withSalary += 1;
    }
    const matchTier =
      tier === null ? 'unscored' : MATCH_TIERS.find((known) => known === tier);
    if (matchTier) {
      facets.matchTiers[matchTier] += 1;
    }
    if (posting.company.trim() !== '') {
      companies.set(posting.company, (companies.get(posting.company) ?? 0) + 1);
    }
    if (!UNINFORMATIVE_LOCATIONS.has(posting.location.trim().toLowerCase())) {
      locations.set(
        posting.location,
        (locations.get(posting.location) ?? 0) + 1,
      );
    }
    if (posting.remote_scope === 'worldwide') {
      facets.worldwide += 1;
    } else if (posting.remote_scope === 'unknown') {
      facets.reachUnknown += 1;
    } else if (posting.remote_scope === 'restricted') {
      new Set(posting.location_restrictions).forEach(countCountry);
    } else if (posting.remote_scope === null) {
      countCountry(posting.country);
    }
  }

  return {
    ...facets,
    companies: topFacetValues(companies),
    locations: topFacetValues(locations),
    countries: topFacetValues(countries),
  };
}

function topFacetValues(counts: Map<string, number>): FeedFacetValueDto[] {
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) =>
      a.count !== b.count
        ? b.count - a.count
        : a.value < b.value
          ? -1
          : a.value > b.value
            ? 1
            : 0,
    )
    .slice(0, MAX_FACET_VALUES);
}

/** A state row with its posting as a wire `FeedItem` (contract 3.1). */
export function toFeedItem(row: FeedRow, ctx: FeedItemContext): FeedItemDto {
  const match = stateMatchToDto(row);
  const outdatedReason = match ? scoreOutdatedReason(row, ctx) : null;
  const seenAt = postingSeenAt(
    row.posting.last_seen_at,
    ctx.boardSeenAt.get(row.posting_id),
  );
  return {
    postingId: row.posting_id,
    job: postingToJobListingDto(row.posting, {
      snippet: ctx.snippet,
      terms: ctx.listingTerms(row.posting.source),
    }),
    state: toJobStateDto(
      row,
      row.tailored_cv_id !== null && ctx.existingCvIds.has(row.tailored_cv_id),
    ),
    isNew: isNewState(row, ctx.latestRunStartedAt),
    isStale: isStalePosting(row.posting, seenAt, ctx.now),
    providerLastSeenAt: seenAt.toISOString(),
    match,
    scoreOutdated: outdatedReason !== null,
    outdatedReason,
    scorable: isScorable(row),
    requirements: toJobRequirementsDto(
      ctx.requirements.get(
        contentHashForUser(row.posting, row.custom_description),
      ),
    ),
    scoring: ctx.scoring.get(row.posting_id)?.scoring ?? null,
    scoringRunId: ctx.scoring.get(row.posting_id)?.runId ?? null,
  };
}
