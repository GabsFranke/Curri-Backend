import { Injectable } from '@nestjs/common';
import { type JobPosting, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import {
  JobCacheService,
  KEYWORD_FALLBACK_MODEL,
} from '../../shared/cache/job-cache.service';
import type { JobSearchFiltersDto } from '../../dto/job-search-filters.dto';
import { toSearchFiltersDto } from '../../dto/job.mappers';
import { jobNotFoundError } from '../../dto/jobs-http-errors';
import {
  contentHashForUser,
  EXCERPT_ONLY_WHERE,
  isScorable,
} from '../core/custom-description.util';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import {
  FREE_MATCH_JOB_LIMIT,
  MAX_JOBS_PER_RUN,
  MAX_SELECTION_IDS,
  SELECTION_READ_SLACK,
} from '../core/jobs-dashboard.constants';
import { ProfileReadingService } from '../../shared/profile-reading/profile-reading.service';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import type { FeedQueryDto, FeedView } from '../feed/dto/feed.dto';
import {
  FEED_SORT_ORDERS,
  outdatedByScorer,
  scoreOutdatedReason,
} from '../feed/feed-query.builder';
import {
  OUTDATED_SELECTION_REASONS,
  type OutdatedSelectionReason,
  type ScoreSelection,
  type ScoreSelectionKind,
} from './dto/runs.dto';

/** A selected posting of the user's feed, as a run will score it. */
export interface SelectedState {
  posting_id: string;
  posting: JobPosting;
  custom_description: string | null;
  match_scored_at: Date | null;
}

/** A selection resolved on the server (see {@link ScoreSelectionResolver}). */
export interface ResolvedSelection {
  kind: ScoreSelectionKind;
  /**
   * The postings a run would hold now, in run order: request order for
   * `ids`, best relevance first otherwise. Postings pending in the user's
   * active runs, and postings that cannot be scored
   * ({@link isScorable}), are left out.
   */
  states: SelectedState[];
  /** `ids` only: requested ids with no state row, skipped as `NOT_FOUND`. */
  notFound: string[];
  /**
   * `ids`: distinct ids in the feed. `filters` and `top`: unscored postings
   * passing the filters and view, before the pending ones and the cap.
   */
  matchingJobs: number;
  /** Matching postings pending in the user's active runs (left out). */
  alreadyQueuedJobs: number;
  /**
   * Selected postings that cannot be scored ({@link isScorable}: only a
   * short excerpt with no pasted description, or too little description),
   * left out of every kind. `ids`: every such requested posting not
   * pending. `filters` and `top`: every excerpt not pending, plus the rows
   * too short read before the cap was reached.
   */
  unscorableJobs: number;
  /**
   * `outdated` only: the selected postings whose refresh is free (outdated
   * by the scorer); empty for the other kinds.
   */
  freePostingIds: ReadonlySet<string>;
  /** 50 for `ids`, 200 otherwise, 25 when the run would be free. */
  cap: number;
  /** More postings matched than the cap (or `n`) let in. */
  capped: boolean;
  /** The selection as requested, stored on the run for audit. */
  json: Prisma.InputJsonObject;
}

/** Options of {@link ScoreSelectionResolver.resolve}. */
export interface ResolveSelectionOptions {
  /** Posting ids pending in the user's active runs. */
  pending: ReadonlySet<string>;
  /** The run would use the free match (25-job cap). */
  free: boolean;
  now?: Date;
}

/** The state and posting fields a run needs from each selected row. */
const SELECTED_STATE_SELECT = {
  posting_id: true,
  custom_description: true,
  match_scored_at: true,
  posting: true,
} satisfies Prisma.UserJobStateSelect;

/**
 * What tells why a stored score is outdated and whether the row can be
 * refreshed, without the posting's description (up to 2000 rows are read).
 */
const OUTDATED_STATE_SELECT = {
  posting_id: true,
  custom_description: true,
  match_scored_at: true,
  match_score: true,
  match_profile_fingerprint: true,
  match_content_hash: true,
  match_scorer_version: true,
  match_reading_id: true,
  posting: {
    select: {
      title: true,
      company: true,
      content_hash: true,
      description_complete: true,
    },
  },
} satisfies Prisma.UserJobStateSelect;

/**
 * The feed request of a `filters` or `top` selection: its filters without
 * `matchTiers` (unscored postings have no tier, so a tier filter would
 * select nothing), its view (default `all`) and the `relevance` sort.
 */
export function selectionFeedQuery(
  filters: JobSearchFiltersDto | undefined,
  view: FeedView | undefined,
): FeedQueryDto {
  const rest: JobSearchFiltersDto = { ...filters };
  delete rest.matchTiers;
  return { ...rest, view: view ?? 'all', sort: 'relevance' };
}

/**
 * Resolves a scoring selection on the server, through the feed query
 * ({@link FeedWhereResolver}), so a selection and the feed agree:
 *
 * - `ids`: the user's state rows of the distinct ids, in request order.
 *   Ids with no row are skipped as `NOT_FOUND`; none at all is 404
 *   `JOB_NOT_FOUND`. Scored postings are kept (re-score).
 * - `filters` and `top`: the unscored rows of the view passing the filters
 *   (`matchTiers` ignored), by the feed's `relevance` order, at most the
 *   cap (and `n`).
 * - `outdated`: every scored row the user has not hidden (saved, applied
 *   and old postings too: no view or posted-date rule) whose score is
 *   outdated for one of the reasons (`scoreOutdatedReason`; never
 *   `description`) and whose requirements are cached at any age (a refresh
 *   never extracts; the others stay outdated for a manual Re-score), those
 *   outdated by the scorer (free) first, each by relevance, at most 200.
 *   A `profile` row already scored with the newest reading is left out
 *   while that reading is stale and no fresh one can come soon
 *   (`ProfileReadingService.canReadSoon`): its refresh would change
 *   nothing.
 *
 * Pending postings (already queued or scoring) and postings that cannot be
 * scored ({@link isScorable}) are left out and counted; excerpts are left
 * out in the query itself, so they never use up the rows read. A selection
 * left with nothing to score is refused when it is started
 * (`NOTHING_TO_SCORE`).
 */
@Injectable()
export class ScoreSelectionResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly feedWhere: FeedWhereResolver,
    private readonly fingerprints: ProfileFingerprintService,
    private readonly jobCache: JobCacheService,
    private readonly readings: ProfileReadingService,
  ) {}

  /**
   * @throws 404 `JOB_NOT_FOUND` when no requested id is in the feed
   * @throws 400 `UNKNOWN_CURRENCY` for a salary currency with no rate
   */
  async resolve(
    userId: string,
    selection: ScoreSelection,
    options: ResolveSelectionOptions,
  ): Promise<ResolvedSelection> {
    if (selection.kind === 'ids') {
      return this.resolveIds(userId, selection.postingIds, options);
    }
    if (selection.kind === 'outdated') {
      return this.resolveOutdated(
        userId,
        selection.reasons?.length
          ? [...new Set(selection.reasons)]
          : [...OUTDATED_SELECTION_REASONS],
        options,
      );
    }
    const query = selectionFeedQuery(selection.filters, selection.view);
    const n = selection.kind === 'top' ? selection.n : undefined;
    const resolved = await this.resolveQuery(userId, query, n, options);
    return {
      ...resolved,
      kind: selection.kind,
      freePostingIds: new Set(),
      json: {
        kind: selection.kind,
        ...(n === undefined ? {} : { n }),
        view: query.view ?? 'all',
        filters: { ...toSearchFiltersDto({ ...selection.filters }) },
      },
    };
  }

  private async resolveIds(
    userId: string,
    postingIds: string[],
    options: ResolveSelectionOptions,
  ): Promise<ResolvedSelection> {
    const requested = [...new Set(postingIds)];
    const rows = await this.prisma.userJobState.findMany({
      where: { auth0_user_id: userId, posting_id: { in: requested } },
      select: SELECTED_STATE_SELECT,
    });
    const byId = new Map(rows.map((row) => [row.posting_id, row]));
    const known = requested.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    if (known.length === 0) {
      throw jobNotFoundError();
    }
    const notPending = known.filter(
      (row) => !options.pending.has(row.posting_id),
    );
    const states = notPending.filter((row) => isScorable(row));
    const cap = options.free ? FREE_MATCH_JOB_LIMIT : MAX_SELECTION_IDS;
    return {
      kind: 'ids',
      states,
      notFound: requested.filter((id) => !byId.has(id)),
      matchingJobs: known.length,
      alreadyQueuedJobs: known.length - notPending.length,
      unscorableJobs: notPending.length - states.length,
      freePostingIds: new Set(),
      cap,
      capped: states.length > cap,
      json: { kind: 'ids', postingIds: requested },
    };
  }

  /**
   * The `outdated` selection (see the class comment). A user holds at most
   * 2000 rows, so the scored ones are read whole (without descriptions) and
   * their reasons computed here, as the feed computes them; the postings of
   * the first rows that can be taken are read in full.
   */
  private async resolveOutdated(
    userId: string,
    reasons: OutdatedSelectionReason[],
    options: ResolveSelectionOptions,
  ): Promise<ResolvedSelection> {
    const [rows, fingerprint, newest] = await Promise.all([
      this.prisma.userJobState.findMany({
        where: {
          auth0_user_id: userId,
          hidden_at: null,
          match_scored_at: { not: null },
          NOT: { match_score: { equals: Prisma.DbNull } },
        },
        orderBy: FEED_SORT_ORDERS.relevance(),
        select: OUTDATED_STATE_SELECT,
      }),
      this.fingerprints.compute(userId),
      this.prisma.profileReading.findFirst({
        where: { auth0_user_id: userId, status: 'done' },
        orderBy: { created_at: 'desc' },
        select: { id: true },
      }),
    ]);
    const context = { fingerprint, hasReading: newest !== null };
    let readSoon: Promise<boolean> | undefined;
    const withReason: typeof rows = [];
    for (const row of rows) {
      const reason = scoreOutdatedReason(row, context);
      if (
        reason === null ||
        reason === 'description' ||
        !reasons.includes(reason)
      ) {
        continue;
      }
      // Scored with the newest reading, which is stale: only a fresh
      // reading would change it.
      if (
        reason === 'profile' &&
        newest !== null &&
        row.match_reading_id === newest.id &&
        !(await (readSoon ??= this.readings.canReadSoon(userId)))
      ) {
        continue;
      }
      withReason.push(row);
    }
    // A refresh never extracts: only jobs whose requirements are cached.
    const hashOf = (row: (typeof rows)[number]) =>
      contentHashForUser(row.posting, row.custom_description);
    const cache = withReason.length
      ? await this.jobCache.getByHashes(withReason.map(hashOf), undefined, {
          anyAge: true,
        })
      : new Map<string, never>();
    const outdated = withReason.filter((row) => {
      const entry = cache.get(hashOf(row));
      return !!entry && entry.requirements.modelUsed !== KEYWORD_FALLBACK_MODEL;
    });
    const free = outdated.filter((row) => outdatedByScorer(row));
    const paid = outdated.filter((row) => !outdatedByScorer(row));
    const notPending = [...free, ...paid].filter(
      (row) => !options.pending.has(row.posting_id),
    );
    // An excerpt is told without its description; a description too short
    // is, like the other kinds, counted among the rows read for the cap.
    const notExcerpt = notPending.filter(
      (row) =>
        row.custom_description !== null || row.posting.description_complete,
    );
    const window = notExcerpt.slice(0, MAX_JOBS_PER_RUN + SELECTION_READ_SLACK);
    const postings = new Map(
      (
        await this.prisma.jobPosting.findMany({
          where: { id: { in: window.map((row) => row.posting_id) } },
        })
      ).map((posting) => [posting.id, posting]),
    );
    const states: SelectedState[] = [];
    let tooShort = 0;
    let read = 0;
    for (const row of window) {
      if (states.length >= MAX_JOBS_PER_RUN) {
        break;
      }
      read += 1;
      const posting = postings.get(row.posting_id);
      if (!posting) {
        continue;
      }
      const state: SelectedState = {
        posting_id: row.posting_id,
        custom_description: row.custom_description,
        match_scored_at: row.match_scored_at,
        posting,
      };
      if (isScorable(state)) {
        states.push(state);
      } else {
        tooShort += 1;
      }
    }
    const freeIds = new Set(free.map((row) => row.posting_id));
    return {
      kind: 'outdated',
      states,
      notFound: [],
      matchingJobs: outdated.length,
      alreadyQueuedJobs: outdated.length - notPending.length,
      unscorableJobs: notPending.length - notExcerpt.length + tooShort,
      freePostingIds: new Set(
        states.map((state) => state.posting_id).filter((id) => freeIds.has(id)),
      ),
      cap: MAX_JOBS_PER_RUN,
      capped: read < notExcerpt.length,
      json: { kind: 'outdated', reasons },
    };
  }

  private async resolveQuery(
    userId: string,
    query: FeedQueryDto,
    n: number | undefined,
    options: ResolveSelectionOptions,
  ): Promise<Omit<ResolvedSelection, 'kind' | 'json' | 'freePostingIds'>> {
    const feed = await this.feedWhere.resolve(userId, query, options.now);
    const base: Prisma.UserJobStateWhereInput = {
      AND: [feed.where, { match_scored_at: null }],
    };
    const pending = [...options.pending];
    const cap = options.free ? FREE_MATCH_JOB_LIMIT : MAX_JOBS_PER_RUN;
    const limit = Math.min(cap, n ?? cap);
    const open: Prisma.UserJobStateWhereInput =
      pending.length > 0
        ? { AND: [base, { posting_id: { notIn: pending } }] }
        : base;

    const [matchingJobs, alreadyQueuedJobs, excerpts, rows] = await Promise.all(
      [
        this.prisma.userJobState.count({ where: base }),
        pending.length > 0
          ? this.prisma.userJobState.count({
              where: { AND: [base, { posting_id: { in: pending } }] },
            })
          : 0,
        this.prisma.userJobState.count({
          where: { AND: [open, EXCERPT_ONLY_WHERE] },
        }),
        this.prisma.userJobState.findMany({
          where: { AND: [open, { NOT: EXCERPT_ONLY_WHERE }] },
          orderBy: FEED_SORT_ORDERS.relevance(),
          take: limit + SELECTION_READ_SLACK,
          select: SELECTED_STATE_SELECT,
        }),
      ],
    );

    const states: SelectedState[] = [];
    let unscorableJobs = excerpts;
    for (const row of rows) {
      if (states.length >= limit) {
        break;
      }
      if (isScorable(row)) {
        states.push(row);
      } else {
        unscorableJobs += 1;
      }
    }
    return {
      states,
      notFound: [],
      matchingJobs,
      alreadyQueuedJobs,
      unscorableJobs,
      cap,
      capped: matchingJobs - alreadyQueuedJobs - unscorableJobs > states.length,
    };
  }
}
