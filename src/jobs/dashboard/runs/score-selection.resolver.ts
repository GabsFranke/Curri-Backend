import { Injectable } from '@nestjs/common';
import { type JobPosting, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import type { JobSearchFiltersDto } from '../../dto/job-search-filters.dto';
import { toSearchFiltersDto } from '../../dto/job.mappers';
import { jobNotFoundError } from '../../dto/jobs-http-errors';
import {
  EXCERPT_ONLY_WHERE,
  isScorable,
} from '../core/custom-description.util';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import {
  MAX_JOBS_PER_RUN,
  MAX_SELECTION_IDS,
  SELECTION_READ_SLACK,
} from '../core/jobs-dashboard.constants';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import type { FeedQueryDto, FeedView } from '../feed/dto/feed.dto';
import {
  FEED_SORT_ORDERS,
  feedStackKey,
  scoreOutdatedReason,
} from '../feed/feed-query.builder';
import {
  OUTDATED_SELECTION_REASONS,
  type OutdatedSelectionReason,
  type ScoreSelection,
  type ScoreSelectionKind,
  type StacksSelectionDto,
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
   * `ids`, by stack then the feed sort for `stacks`, best relevance first
   * otherwise. Postings pending in the user's active runs, and postings
   * that cannot be scored ({@link isScorable}), are left out.
   */
  states: SelectedState[];
  /** `ids` only: requested ids with no state row, skipped as `NOT_FOUND`. */
  notFound: string[];
  /**
   * `ids`: distinct ids in the feed. `filters` and `top`: unscored postings
   * passing the filters and view, before the pending ones and the cap;
   * `stacks` likewise, in the listed stacks.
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
   * 50 for `ids`, 200 otherwise; when the run would be free, at most the
   * free scores left ({@link capOf}).
   */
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
  /**
   * Free scores the user has left when the run would be free (its jobs are
   * capped at that many); 0 for a paid run.
   */
  freeLeft: number;
  now?: Date;
}

/** A selection's cap: `paidCap`, or the free scores left when fewer and the run is free. */
function capOf(paidCap: number, options: ResolveSelectionOptions): number {
  return options.freeLeft > 0 ? Math.min(paidCap, options.freeLeft) : paidCap;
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
 * re-scored, without the posting's description (up to 2000 rows are read).
 */
const OUTDATED_STATE_SELECT = {
  posting_id: true,
  custom_description: true,
  match_scored_at: true,
  match_score: true,
  match_profile_fingerprint: true,
  match_content_hash: true,
  match_scorer_version: true,
  posting: {
    select: {
      title: true,
      company: true,
      content_hash: true,
      source: true,
      external_id: true,
      description_complete: true,
    },
  },
} satisfies Prisma.UserJobStateSelect;

/**
 * What places a row in its stack and tells whether it can be scored,
 * without the posting's description (up to 2000 rows are read).
 */
const STACK_STATE_SELECT = {
  posting_id: true,
  custom_description: true,
  match_scored_at: true,
  posting: { select: { company: true, description_complete: true } },
} satisfies Prisma.UserJobStateSelect;

/** A row a run may take, read without its posting's description. */
type CandidateRow = Pick<
  SelectedState,
  'posting_id' | 'custom_description' | 'match_scored_at'
> & { posting: Pick<JobPosting, 'description_complete'> };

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
 * The feed request of an `outdated` selection: its filters, `matchTiers`
 * included (the rows it selects are scored, so they have a tier), its view
 * (default `all`) and the `relevance` sort.
 */
export function outdatedFeedQuery(
  filters: JobSearchFiltersDto | undefined,
  view: FeedView | undefined,
): FeedQueryDto {
  return { ...filters, view: view ?? 'all', sort: 'relevance' };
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
 * - `outdated`: the scored rows of the view passing the filters
 *   (`matchTiers` applies: the rows have tiers; no filters and view `all`
 *   by default, so the feed's own rules apply, such as its 60-day posted
 *   window), then those whose score is outdated for one of the reasons
 *   (`scoreOutdatedReason`; never `description`, which the user
 *   re-scores from its card), by relevance, at most the cap.
 *   `matchingJobs` counts them. A normal run re-judges them (free while
 *   free scores are left), extracting requirements no longer cached.
 * - `stacks`: the unscored rows of view `all` passing the filters as the
 *   feed applies them (`matchTiers` included), whose stack key
 *   (`feedStackKey`: the company key, or `posting:<id>` for a placeholder
 *   company) is listed, every job of each stack and not only the ones a
 *   feed page holds; in the order of the keys, the feed sort inside each
 *   stack, at most the cap.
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
        selection.filters,
        selection.view,
        options,
      );
    }
    if (selection.kind === 'stacks') {
      return this.resolveStacks(userId, selection, options);
    }
    const query = selectionFeedQuery(selection.filters, selection.view);
    const n = selection.kind === 'top' ? selection.n : undefined;
    const resolved = await this.resolveQuery(userId, query, n, options);
    return {
      ...resolved,
      kind: selection.kind,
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
    const scorable = notPending.filter((row) => isScorable(row));
    const cap = capOf(MAX_SELECTION_IDS, options);
    // A free run takes the first ids, in request order, up to the free scores left.
    const states = scorable.slice(0, cap);
    return {
      kind: 'ids',
      states,
      notFound: requested.filter((id) => !byId.has(id)),
      matchingJobs: known.length,
      alreadyQueuedJobs: known.length - notPending.length,
      unscorableJobs: notPending.length - scorable.length,
      cap,
      capped: scorable.length > cap,
      json: { kind: 'ids', postingIds: requested },
    };
  }

  /**
   * The `outdated` selection (see the class comment). A user holds at most
   * 2000 rows, so the scored ones of the feed query are read whole (without
   * descriptions) and their reasons computed here, as the feed computes
   * them; the postings of the first rows that can be taken are read in full.
   */
  private async resolveOutdated(
    userId: string,
    reasons: OutdatedSelectionReason[],
    filters: JobSearchFiltersDto | undefined,
    view: FeedView | undefined,
    options: ResolveSelectionOptions,
  ): Promise<ResolvedSelection> {
    const query = outdatedFeedQuery(filters, view);
    const [feed, fingerprint] = await Promise.all([
      this.feedWhere.resolve(userId, query, options.now),
      this.fingerprints.compute(userId),
    ]);
    const rows = await this.prisma.userJobState.findMany({
      where: {
        AND: [
          feed.where,
          {
            match_scored_at: { not: null },
            NOT: { match_score: { equals: Prisma.DbNull } },
          },
        ],
      },
      orderBy: feed.orderBy,
      select: OUTDATED_STATE_SELECT,
    });
    const outdated = rows.filter((row) => {
      const reason = scoreOutdatedReason(row, { fingerprint });
      return (
        reason !== null && reason !== 'description' && reasons.includes(reason)
      );
    });
    return {
      kind: 'outdated',
      ...(await this.takeRows(outdated, options)),
      json: {
        kind: 'outdated',
        reasons,
        view: query.view ?? 'all',
        filters: { ...toSearchFiltersDto({ ...filters }) },
      },
    };
  }

  /**
   * The `stacks` selection (see the class comment). Like `outdated`, the
   * unscored rows of the feed query are read whole (without descriptions),
   * kept by their stack key and ordered by the listed keys, the feed sort
   * inside each.
   */
  private async resolveStacks(
    userId: string,
    selection: StacksSelectionDto,
    options: ResolveSelectionOptions,
  ): Promise<ResolvedSelection> {
    const stackKeys = [...new Set(selection.stackKeys)];
    const place = new Map(stackKeys.map((key, index) => [key, index]));
    const feed = await this.feedWhere.resolve(
      userId,
      { ...selection.filters, view: 'all', sort: selection.sort },
      options.now,
    );
    const rows = await this.prisma.userJobState.findMany({
      where: { AND: [feed.where, { match_scored_at: null }] },
      orderBy: feed.orderBy,
      select: STACK_STATE_SELECT,
    });
    const matching = rows
      .flatMap((row) => {
        const index = place.get(
          feedStackKey(row.posting_id, row.posting.company),
        );
        return index === undefined ? [] : [{ row, index }];
      })
      // Stable: the feed order stays inside each stack.
      .sort((a, b) => a.index - b.index)
      .map(({ row }) => row);
    return {
      kind: 'stacks',
      ...(await this.takeRows(matching, options)),
      json: {
        kind: 'stacks',
        stackKeys,
        view: 'all',
        sort: selection.sort,
        filters: { ...toSearchFiltersDto({ ...selection.filters }) },
      },
    };
  }

  /**
   * What a run takes of `matching` (rows read without descriptions, in run
   * order): the rows not pending and not an excerpt, the postings of the
   * first of them read in full, at most the cap; a description too short
   * is, like the other kinds, counted among the rows read for the cap.
   */
  private async takeRows(
    matching: ReadonlyArray<CandidateRow>,
    options: ResolveSelectionOptions,
  ): Promise<Omit<ResolvedSelection, 'kind' | 'json'>> {
    const notPending = matching.filter(
      (row) => !options.pending.has(row.posting_id),
    );
    const cap = capOf(MAX_JOBS_PER_RUN, options);
    // An excerpt is told without its description.
    const notExcerpt = notPending.filter(
      (row) =>
        row.custom_description !== null || row.posting.description_complete,
    );
    const window = notExcerpt.slice(0, cap + SELECTION_READ_SLACK);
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
      if (states.length >= cap) {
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
    return {
      states,
      notFound: [],
      matchingJobs: matching.length,
      alreadyQueuedJobs: matching.length - notPending.length,
      unscorableJobs: notPending.length - notExcerpt.length + tooShort,
      cap,
      capped: read < notExcerpt.length,
    };
  }

  private async resolveQuery(
    userId: string,
    query: FeedQueryDto,
    n: number | undefined,
    options: ResolveSelectionOptions,
  ): Promise<Omit<ResolvedSelection, 'kind' | 'json'>> {
    const feed = await this.feedWhere.resolve(userId, query, options.now);
    const base: Prisma.UserJobStateWhereInput = {
      AND: [feed.where, { match_scored_at: null }],
    };
    const pending = [...options.pending];
    const cap = capOf(MAX_JOBS_PER_RUN, options);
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
