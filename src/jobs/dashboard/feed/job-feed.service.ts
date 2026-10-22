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
import {
  type FeedStack,
  loadedStacks,
  pageStackKey,
  pageStacks,
  stackFeedItems,
  type StackItem,
  toFeedFacets,
} from '../../shared/feed/posting-feed.query';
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
  FeedFacetsResponseDto,
  FeedItemDto,
  FeedQueryDto,
  FeedResponseDto,
  FeedScoringState,
  FeedStackDto,
  FeedView,
  JobRequirementsDto,
  PostingDetailResponseDto,
} from './dto/feed.dto';
import {
  feedCountWheres,
  type FeedQuery,
  feedViewWhere,
  isNewState,
  isStalePosting,
  scoreOutdatedReason,
  newCountWhere,
} from './feed-query.builder';

export {
  type FacetRow,
  type FeedStack,
  toFeedFacets,
} from '../../shared/feed/posting-feed.query';

/** A `user_job_states` row with its posting. */
export type FeedRow = UserJobState & { posting: JobPosting };

/** The columns {@link stackFeedRows} reads. */
export type StackRow = Pick<UserJobState, 'posting_id'> & {
  posting: Pick<JobPosting, 'company'>;
};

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
 * Feed rows, in feed order, grouped by company ({@link stackFeedItems}): a
 * stack sits where its first row appears (its best job under the sort) and
 * keeps its rows in order.
 */
export function stackFeedRows(rows: readonly StackRow[]): FeedStack[] {
  return stackFeedItems(rows.map(stackItemOf));
}

/** A feed row as a {@link StackItem}. */
function stackItemOf(row: StackRow): StackItem {
  return { id: row.posting_id, company: row.posting.company };
}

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
  /** `started_at` of the user's newest search run, null when none or not started. */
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
    private readonly providers: ProviderRegistry,
    private readonly feedWhere: FeedWhereResolver,
    private readonly jobCache: JobCacheService,
    private readonly userState: JobsUserStateService,
  ) {}

  /**
   * `GET feed`: one page of the view, filtered and sorted in SQL, with the
   * badge counts (independent of view and filters). A page past the end
   * returns no items and `hasMore: false`. View `all` holds the jobs of
   * the user's newest search run ({@link FeedWhereResolver.newestSearchRun}),
   * which is also the run "new" is measured from.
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
    const latestRun = await this.feedWhere.newestSearchRun(userId);
    const feed = await this.feedWhere.resolve(userId, query, now, latestRun);
    const counts = feedCountWheres(userId);
    const all = (query.view ?? 'all') === 'all';

    const [read, saved, applied, hidden, fingerprint] = await Promise.all([
      all && query.stackKey !== undefined
        ? this.readStackKeyPage(userId, feed, query.stackKey)
        : all && query.stack === true && !query.companies?.length
          ? this.readStackedPage(userId, feed)
          : this.readFlatPage(feed),
      this.prisma.userJobState.count({ where: counts.saved }),
      this.prisma.userJobState.count({ where: counts.applied }),
      this.prisma.userJobState.count({ where: counts.hidden }),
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
   * One page of company stacks ({@link pageStacks} over every matching
   * row, read with its company only): `skip` and `take` count stacks, and
   * the jobs each holds are read in full.
   * `total` is the rows read, so no `count` is made. A stack whose held
   * rows are all gone by the full read (a prune in between) is left out of
   * the page; `total`, `stackTotal` and `hasMore` stay as first read, so
   * the next page starts where this one ends.
   */
  private async readStackedPage(
    userId: string,
    feed: FeedQuery,
  ): Promise<FeedPage> {
    const page = pageStacks(
      (await this.readStackRows(feed)).map(stackItemOf),
      feed.skip,
      feed.take,
    );
    const rows = await this.readRows(
      userId,
      page.stacks.flatMap((stack) => stack.held),
    );
    return {
      rows,
      total: page.total,
      hasMore: page.hasMore,
      stacks: loadedStacks(page, new Set(rows.map((row) => row.posting_id))),
      stackTotal: page.stackTotal,
    };
  }

  /**
   * One page of the matching rows of the stack `stackKey`
   * ({@link pageStackKey}), in feed order; `skip` and `take` count those
   * rows.
   */
  private async readStackKeyPage(
    userId: string,
    feed: FeedQuery,
    stackKey: string,
  ): Promise<FeedPage> {
    const page = pageStackKey(
      (await this.readStackRows(feed)).map(stackItemOf),
      stackKey,
      feed.skip,
      feed.take,
    );
    return {
      rows: await this.readRows(userId, page.postingIds),
      total: page.total,
      hasMore: page.hasMore,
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
   * condition: no filters, no date rule; view `all` = the jobs of the newest
   * search run, as in {@link getFeed}), for the filter dialog. One read of
   * the view's rows; feeds are capped near 2000 rows per user.
   */
  async getFacets(
    userId: string,
    view: FeedView = 'all',
  ): Promise<FeedFacetsResponseDto> {
    const searchRun =
      view === 'all' ? await this.feedWhere.newestSearchRun(userId) : null;
    const rows = await this.prisma.userJobState.findMany({
      where: feedViewWhere(userId, view, searchRun?.id),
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
      this.feedWhere.newestSearchRun(userId),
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
