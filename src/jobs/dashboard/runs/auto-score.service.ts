import { Injectable } from '@nestjs/common';
import type { JobSearchRun, Prisma, UserJobState } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { toSearchFiltersDto } from '../../dto/job.mappers';
import type { JobSearchFiltersDto } from '../../dto/job-search-filters.dto';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import {
  AUTO_SCORE_DEFAULT_LIMIT_CENTS,
  MAX_JOBS_PER_RUN,
  PROFILE_SECTIONS_REQUIRED,
} from '../core/jobs-dashboard.constants';
import { FEED_SORT_ORDERS } from '../feed/feed-query.builder';
import { JobsUserStateService } from '../jobs-user-state.service';
import type {
  AutoScoreOutcomeDto,
  AutoScoreSkipReason,
  RemainingSelectionDto,
} from './dto/runs.dto';
import { MatchPricingService } from './match-pricing.service';
import { type AutoCandidates, MatchQueueService } from './match-queue.service';
import { isAutoScoreRun } from './match-run-usage';
import { isScorable } from '../core/custom-description.util';
import {
  selectionFeedQuery,
  type SelectedState,
} from './score-selection.resolver';

/** An auto-score outcome as stored on a search run (`run` is read later). */
export type StoredAutoScoreOutcome = Omit<AutoScoreOutcomeDto, 'run'>;

/** A row of a search run as {@link AutoScoreService} read it before the lock. */
interface ClassifiedRow {
  postingId: string;
  /** {@link isScorable} when it was read. */
  scorable: boolean;
}

/** The filters of a search run without `matchTiers` (unscored rows have none). */
function scoringFilters(
  run: Pick<JobSearchRun, 'filters'>,
): JobSearchFiltersDto {
  const filters: JobSearchFiltersDto = { ...toSearchFiltersDto(run.filters) };
  delete filters.matchTiers;
  return filters;
}

/**
 * `where` fragment: the rows after `last` in the feed's relevance order
 * (`last_found_at desc, relevance_rank asc nulls last, id asc`), for keyset
 * pages that neither skip nor repeat a row when rows leave the query
 * between pages.
 */
function afterInRelevanceOrder(
  last: Pick<UserJobState, 'id' | 'last_found_at' | 'relevance_rank'>,
): Prisma.UserJobStateWhereInput {
  const laterSameFound: Prisma.UserJobStateWhereInput =
    last.relevance_rank === null
      ? { relevance_rank: null, id: { gt: last.id } }
      : {
          OR: [
            { relevance_rank: { gt: last.relevance_rank } },
            { relevance_rank: null },
            { relevance_rank: last.relevance_rank, id: { gt: last.id } },
          ],
        };
  return {
    OR: [
      { last_found_at: { lt: last.last_found_at } },
      { AND: [{ last_found_at: last.last_found_at }, laterSameFound] },
    ],
  };
}

/** "Score the rest" over the run's filters: the top `n` unscored postings. */
function remainingSelection(
  run: Pick<JobSearchRun, 'filters'>,
  n: number,
): RemainingSelectionDto | null {
  return n > 0
    ? {
        kind: 'top',
        n: Math.min(n, MAX_JOBS_PER_RUN),
        filters: scoringFilters(run),
        view: 'all',
      }
    : null;
}

/** The limit a search run snapshotted at its start. */
function limitAtStart(
  run: Pick<JobSearchRun, 'auto_score_limit_cents'>,
): number {
  return run.auto_score_limit_cents ?? AUTO_SCORE_DEFAULT_LIMIT_CENTS;
}

/** An outcome with every count 0, for `status`. */
function outcomeOf(
  run: Pick<JobSearchRun, 'auto_score_limit_cents'>,
  status: StoredAutoScoreOutcome['status'],
  more: Partial<StoredAutoScoreOutcome> = {},
): StoredAutoScoreOutcome {
  return {
    status,
    skipReason: null,
    matchRunId: null,
    limitCents: limitAtStart(run),
    candidates: 0,
    inOtherRuns: 0,
    unscorable: 0,
    queued: 0,
    leftUnscored: 0,
    stoppedBy: null,
    estimatedCostCents: 0,
    requiredCents: null,
    balanceCents: null,
    availableCents: null,
    remainingSelection: null,
    ...more,
  };
}

/**
 * The outcome of a run whose auto-score did not run (the search run
 * stopped first, or the step failed): nothing was counted, so "score the
 * rest" offers the top 200 unscored postings of its filters.
 */
export function notStartedAutoScore(
  run: Pick<JobSearchRun, 'filters' | 'auto_score_limit_cents'>,
): StoredAutoScoreOutcome {
  return outcomeOf(run, 'not_started', {
    remainingSelection: remainingSelection(run, MAX_JOBS_PER_RUN),
  });
}

/**
 * The outcome recovery stores for a run that had auto-score on and stopped
 * before storing one: `queued` with the auto-score run this search run
 * queued, if any, counted as all there is (`candidates = queued`; a later
 * write of its worker corrects the counts) and, as nothing else was
 * counted, "score the rest" over the top 200 unscored postings of its
 * filters; else {@link notStartedAutoScore}.
 */
export async function recoveredAutoScore(
  prisma: PrismaService,
  run: Pick<JobSearchRun, 'id' | 'filters' | 'auto_score_limit_cents'>,
): Promise<StoredAutoScoreOutcome> {
  const queued = (
    await prisma.jobMatchRun.findMany({
      where: { search_run_id: run.id, origin: 'auto' },
      select: {
        id: true,
        total: true,
        estimated_cost_cents: true,
        free: true,
        selection: true,
      },
    })
  ).find(isAutoScoreRun);
  if (!queued) {
    return notStartedAutoScore(run);
  }
  return outcomeOf(run, 'queued', {
    matchRunId: queued.id,
    candidates: queued.total,
    queued: queued.total,
    estimatedCostCents: queued.estimated_cost_cents?.toNumber() ?? 0,
    remainingSelection: remainingSelection(run, MAX_JOBS_PER_RUN),
  });
}

/** A stored outcome as the JSON column holds it. */
export function autoScoreJson(
  outcome: StoredAutoScoreOutcome,
): Prisma.InputJsonObject {
  return {
    ...outcome,
    remainingSelection: outcome.remainingSelection
      ? {
          ...outcome.remainingSelection,
          filters: { ...outcome.remainingSelection.filters },
        }
      : null,
  };
}

/**
 * Auto-score (scoring design 4): after a search run recorded its
 * results, queues a run over the new jobs that pass the run's filters,
 * best matches first: free while the user has free scores left (as many
 * jobs as there are free scores), else paid up to the limit.
 *
 * Candidates: the run's rows (`last_run_id`) that pass the feed query of
 * the filter snapshot (view `all`, so neither hidden nor applied, and
 * posted in the last 60 days unless the filters say otherwise;
 * `matchTiers` ignored) and are unscored, by `relevance_rank`. The snapshot, not the current draft,
 * decides: the search ran with it, and the user pressed Search with it
 * visible. The rows are read and classified first, through the pool
 * ({@link classifyRows}); `MatchQueueService.enqueueAuto` then decides
 * under the lock (settings read again, packing within min(limit,
 * available)) and counts the candidates in that transaction
 * ({@link readCandidates}), so the counts add up and "score the rest"
 * (`top` over the same filters, in view `all`: the newest search's jobs)
 * resolves to exactly the scorable ones left. A user with no filled profile section
 * ({@link PROFILE_SECTIONS_REQUIRED}) is skipped (`profile_incomplete`):
 * scoring against an empty profile buys no signal.
 */
@Injectable()
export class AutoScoreService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userState: JobsUserStateService,
    private readonly feedWhere: FeedWhereResolver,
    private readonly pricing: MatchPricingService,
    private readonly queue: MatchQueueService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Decides and stores the auto-score outcome of `run` (by id, at once, so
   * a run recovered from then on keeps it). Never throws: an unexpected
   * error is logged and yields `not_started`.
   */
  async enqueueFor(run: JobSearchRun): Promise<StoredAutoScoreOutcome> {
    let outcome: StoredAutoScoreOutcome;
    try {
      outcome = await this.decide(run);
    } catch (error) {
      this.logger.error(
        `Search run ${run.id}: auto-score could not start: ${errorMessage(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return notStartedAutoScore(run);
    }
    try {
      await this.prisma.jobSearchRun.updateMany({
        where: { id: run.id },
        data: { auto_score_outcome: autoScoreJson(outcome) },
      });
    } catch (error) {
      this.logger.warn(
        `Search run ${run.id}: could not store the auto-score outcome yet: ${errorMessage(error)}`,
      );
    }
    return outcome;
  }

  private async decide(run: JobSearchRun): Promise<StoredAutoScoreOutcome> {
    const userId = run.auth0_user_id;
    if (
      (await this.userState.countFilledSections(userId)) <
      PROFILE_SECTIONS_REQUIRED
    ) {
      return outcomeOf(run, 'skipped', { skipReason: 'profile_incomplete' });
    }

    const filters = scoringFilters(run);
    // View `all` of this run, even if another search started since.
    const feed = await this.feedWhere.resolve(
      userId,
      selectionFeedQuery(filters, 'all'),
      undefined,
      run,
    );
    const base: Prisma.UserJobStateWhereInput = {
      AND: [feed.where, { match_scored_at: null }],
    };
    const rows = await this.classifyRows(base);

    const decision = await this.queue.enqueueAuto(userId, {
      searchRunId: run.id,
      limitAtStartCents: limitAtStart(run),
      readCandidates: (tx, pendingIds, take) =>
        this.readCandidates(tx, base, rows, pendingIds, take),
      selection: { kind: 'auto', searchRunId: run.id, filters: { ...filters } },
    });

    const leftUnscored =
      decision.candidates - decision.inOtherRuns - decision.queued;
    const offersRest = !(
      ['disabled', 'profile_incomplete'] as Array<AutoScoreSkipReason | null>
    ).includes(decision.skipReason);
    return {
      status: decision.run ? 'queued' : 'skipped',
      skipReason: decision.skipReason,
      matchRunId: decision.run?.id ?? null,
      limitCents: decision.limitCents,
      candidates: decision.candidates,
      inOtherRuns: decision.inOtherRuns,
      unscorable: decision.unscorable,
      queued: decision.queued,
      leftUnscored,
      stoppedBy: decision.stoppedBy,
      estimatedCostCents: decision.estimatedCostCents,
      requiredCents: decision.requiredCents,
      balanceCents: decision.balanceCents,
      availableCents: decision.availableCents,
      remainingSelection: offersRest
        ? remainingSelection(run, leftUnscored)
        : null,
    };
  }

  /**
   * Every row of `base`, in the feed's relevance order (the order "score
   * the rest" resolves in), a keyset page of 200 at a time (each page after
   * the last row of the one before, so a row scored or hidden meanwhile
   * shifts nothing), each classified scorable or not ({@link isScorable}:
   * only a short excerpt with no pasted description, or too little
   * description). Read through the pool before the billed-operation lock,
   * with only the columns the rule reads: a feed keeps up to
   * `FEED_MAX_POSTINGS` (2,000) rows, each description up to
   * `POSTING_DESCRIPTION_MAX_CHARS` (12,000) characters, which, read
   * inside the lock's transaction, could run past its timeout (auto-score
   * then never started) while the user's other billed operations waited.
   * Nothing the rule reads is written under the lock (a pasted description
   * is not), so reading it before the lock gives up no guarantee; what the
   * lock does protect is checked in {@link readCandidates}.
   */
  private async classifyRows(
    base: Prisma.UserJobStateWhereInput,
  ): Promise<ClassifiedRow[]> {
    const classified: ClassifiedRow[] = [];
    let after: Prisma.UserJobStateWhereInput | null = null;
    for (;;) {
      const rows = await this.prisma.userJobState.findMany({
        where: after ? { AND: [base, after] } : base,
        orderBy: FEED_SORT_ORDERS.relevance(),
        take: MAX_JOBS_PER_RUN,
        select: {
          id: true,
          last_found_at: true,
          relevance_rank: true,
          posting_id: true,
          custom_description: true,
          posting: {
            select: { description: true, description_complete: true },
          },
        },
      });
      for (const row of rows) {
        classified.push({
          postingId: row.posting_id,
          scorable: isScorable(row),
        });
      }
      if (rows.length < MAX_JOBS_PER_RUN) {
        break;
      }
      after = afterInRelevanceOrder(rows[rows.length - 1]);
    }
    return classified;
  }

  /**
   * The candidates as of the lock, in `tx`, from the rows
   * {@link classifyRows} read, in that order. One light query (posting ids
   * only) finds those still in `base`, so a row scored or hidden since (by
   * a run that ended meanwhile, say) is counted nowhere, nor queued again;
   * a row that joined `base` since is left out too. Each row still there
   * is counted: not scorable (`unscorable`), else a candidate, pending in
   * the user's runs (`pendingIds`, read under the lock: `inOtherRuns`) or
   * not (the first `take` of those kept). Only the kept rows are read
   * whole, checked again ({@link isScorable}: a description pasted or
   * removed since; one no longer scorable counts as `unscorable`) and
   * priced through `tx`. So the run queued never holds a posting pending
   * in another run, and the counts add up. "Score the rest" (`top`) goes
   * through the same rule, so it never brings an excerpt back.
   */
  private async readCandidates(
    tx: Prisma.TransactionClient,
    base: Prisma.UserJobStateWhereInput,
    rows: readonly ClassifiedRow[],
    pendingIds: ReadonlySet<string>,
    take: number,
  ): Promise<AutoCandidates> {
    const current = new Set(
      rows.length === 0
        ? []
        : (
            await tx.userJobState.findMany({
              where: {
                AND: [
                  base,
                  { posting_id: { in: rows.map((row) => row.postingId) } },
                ],
              },
              select: { posting_id: true },
            })
          ).map((state) => state.posting_id),
    );
    const keptIds: string[] = [];
    let candidates = 0;
    let inOtherRuns = 0;
    let unscorable = 0;
    for (const row of rows) {
      if (!current.has(row.postingId)) {
        continue;
      }
      if (!row.scorable) {
        unscorable += 1;
        continue;
      }
      candidates += 1;
      if (pendingIds.has(row.postingId)) {
        inOtherRuns += 1;
      } else if (keptIds.length < take) {
        keptIds.push(row.postingId);
      }
    }

    const whole = new Map(
      (keptIds.length === 0
        ? []
        : await tx.userJobState.findMany({
            where: { AND: [base, { posting_id: { in: keptIds } }] },
            select: {
              posting_id: true,
              custom_description: true,
              match_scored_at: true,
              posting: true,
            },
          })
      ).map((state) => [state.posting_id, state]),
    );
    const kept: SelectedState[] = [];
    for (const postingId of keptIds) {
      const state = whole.get(postingId);
      if (!state) {
        // It left `base` between the two reads: counted nowhere.
        candidates -= 1;
      } else if (!isScorable(state)) {
        candidates -= 1;
        unscorable += 1;
      } else {
        kept.push(state);
      }
    }
    return {
      candidates,
      inOtherRuns,
      unscorable,
      jobs: await this.pricing.price(kept, tx),
    };
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
