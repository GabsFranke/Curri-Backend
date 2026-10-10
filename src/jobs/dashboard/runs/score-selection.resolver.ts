import { Injectable } from '@nestjs/common';
import type { JobPosting, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import type { JobSearchFiltersDto } from '../../dto/job-search-filters.dto';
import { toSearchFiltersDto } from '../../dto/job.mappers';
import { jobNotFoundError } from '../../dto/jobs-http-errors';
import { hasExtractableDescription } from '../../shared/extraction/requirement-extractor.service';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import {
  FREE_MATCH_JOB_LIMIT,
  MAX_JOBS_PER_RUN,
  MAX_SELECTION_IDS,
  SELECTION_READ_SLACK,
} from '../core/jobs-dashboard.constants';
import type { FeedQueryDto, FeedView } from '../feed/dto/feed.dto';
import { FEED_SORT_ORDERS } from '../feed/feed-query.builder';
import type { ScoreSelection, ScoreSelectionKind } from './dto/runs.dto';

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
   * active runs are left out.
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
   * Selected postings whose description is too short to score: left out
   * of `filters` and `top` (counted until the cap was reached), kept in
   * `ids` (they are skipped at no cost).
   */
  unscorableJobs: number;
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

/** Whether a selected posting has enough description to be scored. */
export function isScorable(
  state: Pick<SelectedState, 'posting' | 'custom_description'>,
): boolean {
  return hasExtractableDescription({
    description: state.custom_description ?? state.posting.description,
  });
}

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
 *   cap (and `n`), skipping rows too short to score.
 *
 * Pending postings (already queued or scoring) are left out and counted.
 */
@Injectable()
export class ScoreSelectionResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly feedWhere: FeedWhereResolver,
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
    const states = known.filter((row) => !options.pending.has(row.posting_id));
    const cap = options.free ? FREE_MATCH_JOB_LIMIT : MAX_SELECTION_IDS;
    return {
      kind: 'ids',
      states,
      notFound: requested.filter((id) => !byId.has(id)),
      matchingJobs: known.length,
      alreadyQueuedJobs: known.length - states.length,
      unscorableJobs: states.filter((state) => !isScorable(state)).length,
      cap,
      capped: states.length > cap,
      json: { kind: 'ids', postingIds: requested },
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
    const cap = options.free ? FREE_MATCH_JOB_LIMIT : MAX_JOBS_PER_RUN;
    const limit = Math.min(cap, n ?? cap);

    const [matchingJobs, alreadyQueuedJobs, rows] = await Promise.all([
      this.prisma.userJobState.count({ where: base }),
      pending.length > 0
        ? this.prisma.userJobState.count({
            where: { AND: [base, { posting_id: { in: pending } }] },
          })
        : 0,
      this.prisma.userJobState.findMany({
        where:
          pending.length > 0
            ? { AND: [base, { posting_id: { notIn: pending } }] }
            : base,
        orderBy: FEED_SORT_ORDERS.relevance(),
        take: limit + SELECTION_READ_SLACK,
        select: SELECTED_STATE_SELECT,
      }),
    ]);

    const states: SelectedState[] = [];
    let unscorableJobs = 0;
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
