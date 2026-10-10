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
  SELECTION_READ_SLACK,
} from '../core/jobs-dashboard.constants';
import {
  JobsUserStateService,
  pendingPostings,
} from '../jobs-user-state.service';
import type {
  AutoScoreOutcomeDto,
  AutoScoreSkipReason,
  RemainingSelectionDto,
} from './dto/runs.dto';
import { MatchPricingService } from './match-pricing.service';
import { MatchQueueService } from './match-queue.service';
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
 * queued, if any (a later write of its worker corrects the counts), else
 * {@link notStartedAutoScore}.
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
    queued: queued.total,
    estimatedCostCents: queued.estimated_cost_cents?.toNumber() ?? 0,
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
 * unscored, by `relevance_rank`, at most 210 read; rows too short to score
 * are dropped and counted. The snapshot, not the current draft, decides:
 * the search ran with it, and the user pressed Search with it visible.
 * `MatchQueueService.enqueueAuto` then decides under the lock (settings
 * read again, pending postings left out, packing within min(limit,
 * available)). A user with fewer than 3 profile sections is skipped
 * (`profile_incomplete`): scoring against an empty profile buys no signal.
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
    const before = [
      ...pendingPostings(
        await this.userState.activeRuns(this.prisma, userId),
      ).keys(),
    ];
    const [total, rows] = await Promise.all([
      this.prisma.userJobState.count({ where: base }),
      this.prisma.userJobState.findMany({
        where:
          before.length > 0
            ? { AND: [base, { posting_id: { notIn: before } }] }
            : base,
        orderBy: [
          { relevance_rank: { sort: 'asc', nulls: 'last' } },
          { id: 'asc' },
        ],
        take: MAX_JOBS_PER_RUN + SELECTION_READ_SLACK,
        select: {
          posting_id: true,
          custom_description: true,
          match_scored_at: true,
          posting: true,
        },
      }),
    ]);
    const scorable: SelectedState[] = rows.filter(isScorable);
    const unscorable = rows.length - scorable.length;
    const candidates = Math.max(0, total - unscorable);

    const decision = await this.queue.enqueueAuto(userId, {
      searchRunId: run.id,
      limitAtStartCents: limitAtStart(run),
      jobs: await this.pricing.price(scorable),
      countPending: (tx, pendingIds) =>
        tx.userJobState.count({
          where: { AND: [base, { posting_id: { in: pendingIds } }] },
        }),
      selection: { kind: 'auto', searchRunId: run.id, filters: { ...filters } },
    });

    const leftUnscored = Math.max(
      0,
      candidates - decision.inOtherRuns - decision.queued,
    );
    const offersRest = !(
      ['disabled', 'profile_incomplete'] as Array<AutoScoreSkipReason | null>
    ).includes(decision.skipReason);
    return {
      status: decision.run ? 'queued' : 'skipped',
      skipReason: decision.skipReason,
      matchRunId: decision.run?.id ?? null,
      limitCents: decision.limitCents,
      candidates,
      inOtherRuns: decision.inOtherRuns,
      unscorable,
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
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
