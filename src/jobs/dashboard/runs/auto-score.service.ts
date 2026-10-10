import { Injectable } from '@nestjs/common';
import type { JobSearchRun, Prisma } from '@prisma/client';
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
import { JobsUserStateService } from '../jobs-user-state.service';
import type {
  AutoScoreOutcomeDto,
  AutoScoreSkipReason,
  RemainingSelectionDto,
} from './dto/runs.dto';
import { MatchPricingService } from './match-pricing.service';
import { type AutoCandidates, MatchQueueService } from './match-queue.service';
import {
  isScorable,
  selectionFeedQuery,
  type SelectedState,
} from './score-selection.resolver';

/** An auto-score outcome as stored on a search run (`run` is read later). */
export type StoredAutoScoreOutcome = Omit<AutoScoreOutcomeDto, 'run'>;

/** The filters of a search run without `matchTiers` (unscored rows have none). */
function scoringFilters(
  run: Pick<JobSearchRun, 'filters'>,
): JobSearchFiltersDto {
  const filters: JobSearchFiltersDto = { ...toSearchFiltersDto(run.filters) };
  delete filters.matchTiers;
  return filters;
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
  const queued = await prisma.jobMatchRun.findFirst({
    where: { search_run_id: run.id, free: false },
    select: { id: true, total: true, estimated_cost_cents: true },
  });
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
 * results and queued its free match, queues a paid run over the new jobs
 * that pass the run's filters, best matches first, up to the limit.
 *
 * Candidates: the run's rows (`last_run_id`) that pass the feed query of
 * the filter snapshot (view `all`, so not hidden and posted in the last 60
 * days unless the filters say otherwise; `matchTiers` ignored) and are
 * unscored, by `relevance_rank`. The snapshot, not the current draft,
 * decides: the search ran with it, and the user pressed Search with it
 * visible. `MatchQueueService.enqueueAuto` decides under the lock
 * (settings read again, packing within min(limit, available)) and reads
 * the candidates in that transaction ({@link readCandidates}), so the
 * counts add up and "score the rest" (`top` over the same filters, the
 * newest search first) resolves to exactly the scorable ones left. A user
 * with fewer than 3 profile sections is skipped (`profile_incomplete`):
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
    const feed = await this.feedWhere.resolve(
      userId,
      selectionFeedQuery(filters, 'all'),
    );
    const base: Prisma.UserJobStateWhereInput = {
      AND: [feed.where, { last_run_id: run.id }, { match_scored_at: null }],
    };

    const decision = await this.queue.enqueueAuto(userId, {
      searchRunId: run.id,
      limitAtStartCents: limitAtStart(run),
      readCandidates: (tx, pendingIds, take) =>
        this.readCandidates(tx, base, pendingIds, take),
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
   * The rows of `base` in `tx`, in relevance order, a page of 200 at a
   * time, every one classified: too short to score (`unscorable`), else a
   * candidate, pending in the user's runs (`pendingIds`: `inOtherRuns`) or
   * not (the first `take` of those kept and priced through `tx`).
   */
  private async readCandidates(
    tx: Prisma.TransactionClient,
    base: Prisma.UserJobStateWhereInput,
    pendingIds: ReadonlySet<string>,
    take: number,
  ): Promise<AutoCandidates> {
    const kept: SelectedState[] = [];
    let candidates = 0;
    let inOtherRuns = 0;
    let unscorable = 0;
    for (let skip = 0; ; skip += MAX_JOBS_PER_RUN) {
      const rows = await tx.userJobState.findMany({
        where: base,
        orderBy: [
          { relevance_rank: { sort: 'asc', nulls: 'last' } },
          { id: 'asc' },
        ],
        skip,
        take: MAX_JOBS_PER_RUN,
        select: {
          posting_id: true,
          custom_description: true,
          match_scored_at: true,
          posting: true,
        },
      });
      for (const row of rows) {
        if (!isScorable(row)) {
          unscorable += 1;
          continue;
        }
        candidates += 1;
        if (pendingIds.has(row.posting_id)) {
          inOtherRuns += 1;
        } else if (kept.length < take) {
          kept.push(row);
        }
      }
      if (rows.length < MAX_JOBS_PER_RUN) {
        break;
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
