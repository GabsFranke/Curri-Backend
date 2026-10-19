import { Injectable } from '@nestjs/common';
import { type JobMatchRun, type JobPosting, Prisma } from '@prisma/client';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { MatchingService } from '../../shared/matching/matching.service';
import {
  MAX_JOBS_PER_MATCH,
  type JobEvaluatedEvent,
  type JobMatchScore,
  type MatchJobsResult,
} from '../../shared/matching/matching.types';
import { JobPostingsService } from '../../shared/postings/job-postings.service';
import { postingKey } from '../../shared/postings/posting.mapper';
import type { JobListing } from '../../types/job.types';
import {
  contentHashForUser,
  listingForUser,
  isScorable,
} from '../core/custom-description.util';
import { JobsBillingService, type PricedJob } from '../jobs-billing.service';
import { JobsUserStateService } from '../jobs-user-state.service';
import {
  type ScoreSettings,
  toScoreSettings,
} from '../settings/score-settings.util';
import type {
  MatchRunErrorCode,
  MatchRunStatus,
  SkippedPostingDto,
  SkippedPostingReason,
} from './dto/runs.dto';
import { MatchPricingService } from './match-pricing.service';
import { isAutoScoreRun } from './match-run-usage';
import {
  MatchRunSettlementService,
  toUsageJson,
} from './match-run-settlement.service';
import {
  leaseExpiry,
  leaseHeld,
  RUN_WRITE_TX_TIMEOUT_MS,
  RunLeaseLostError,
  startHeartbeat,
} from './run-lease';
import { RunResultsWriter } from './run-results.writer';

/** Everything one execution of a match run works with. */
interface MatchRunContext {
  run: JobMatchRun;
  /** The postings to score by `postingKey(source, external_id)`. */
  postings: Map<string, JobPosting>;
  /**
   * Content hash each score is recorded under, by posting id: of the
   * description the user pasted, when there is one.
   */
  contentHashes: Map<string, string>;
  /**
   * The postings a score write of this run updated: `scored` counts them,
   * not a job whose write was skipped (a row gone, or no longer scorable).
   */
  scoredPostings: Set<string>;
  /** Aborted once the run's lease is lost. */
  controller: AbortController;
  /** The run's `skipped` after the start checks (before any extraction). */
  skippedAtStart: Prisma.InputJsonValue[];
  /**
   * The profile size a paid run's start checks priced its jobs with
   * (`MatchPricingService.profileChars`), which prices each next chunk
   * too; null for a free run, never priced.
   */
  profileChars: number | null;
}

/** What the finished chunks of a run add up to. */
interface ChunkTotals {
  scored: number;
  failedIds: string[];
  usage: TokenUsage[];
  cachedJobs: number;
}

/**
 * A posting the run will score, as it will score it, and as the start
 * checks priced it (a {@link PricedJob}).
 */
interface RunJob {
  posting: JobPosting;
  listing: JobListing;
  contentHash: string;
  /**
   * Its requirements were cached when the start checks priced it; false
   * for a free run, never priced.
   */
  cached: boolean;
}

/** What one chunk's jobs reported ({@link MatchRunWorker.scoreChunk}). */
interface ChunkOutcome {
  /**
   * `matchJobs`' result or, once a balance stop aborted the chunk, the same
   * sums over the jobs its hook reported up to then.
   */
  result: MatchJobsResult;
  /**
   * After a balance stop, the chunk's jobs it left unscored: never started,
   * or aborted in flight before their score came back. Null when the chunk
   * ran to its end.
   */
  unaffordable: RunJob[] | null;
}

/** The start checks' outcome: the jobs to score, or a stop. */
type StartCheck =
  | {
      kind: 'score';
      jobs: RunJob[];
      skipped: Prisma.InputJsonValue[];
      /** See {@link MatchRunContext.profileChars}. */
      profileChars: number | null;
    }
  | {
      kind: 'stop';
      status: Extract<MatchRunStatus, 'failed' | 'cancelled'>;
      error: MatchRunErrorCode;
    }
  | { kind: 'lost' };

/**
 * Whether the run's postings were chosen by the server (a `filters`,
 * `top`, `outdated` or `stacks` selection, or a search run), so a posting
 * the user hid since is left out. Postings the user listed by id are
 * scored as asked.
 */
function isServerResolved(run: JobMatchRun): boolean {
  if (run.origin === 'auto') {
    return true;
  }
  const selection = run.selection;
  return (
    typeof selection === 'object' &&
    selection !== null &&
    !Array.isArray(selection) &&
    (selection.kind === 'filters' ||
      selection.kind === 'top' ||
      selection.kind === 'outdated' ||
      selection.kind === 'stacks')
  );
}

/**
 * Executes one claimed match run (D5, D6). The queue claims it
 * (`MatchQueueService.pump`); this renews its lease every 15 s, and a lost
 * lease aborts the work.
 *
 * 1. Start checks, written in one lease-guarded transaction before any LLM
 *    call: postings whose row or feed state is gone are skipped as
 *    `NOT_FOUND`; postings of a server-resolved selection hidden since the
 *    run was queued as `HIDDEN`; postings no longer scorable
 *    ({@link isScorable}: the pasted full description of an excerpt was
 *    removed while the run waited) as `SHORT_DESCRIPTION`, never priced or
 *    charged. A paid auto-score run whose user turned
 *    auto-score off ends `cancelled` (`AUTO_SCORE_OFF`). A paid run is
 *    priced again (earlier runs may have cached requirements, or cached
 *    ones expired) within the lower of the balance minus what the other
 *    lane's running run and the uncharged ended runs hold, and the cost
 *    the user agreed to (the estimate when it was queued; for an
 *    auto-score run also the auto-score limit now): the largest prefix
 *    that fits is scored, the rest is skipped (`INSUFFICIENT_BALANCE` when
 *    the balance binds, `COST_LIMIT` when the agreed cost does), and
 *    `estimated_cost_cents` becomes the prefix's estimate; when nothing
 *    fits the run fails with that reason and makes no LLM call.
 * 2. The postings in run order, in chunks of {@link MAX_JOBS_PER_MATCH}:
 *    `MatchingService.matchJobs` per chunk (each job's posting reading,
 *    then its judge call). As each job is evaluated its score, the
 *    `scored` increment, its usage (extraction and judge calls) and an
 *    `EXTRACTION_FAILED` skip are written in one guarded transaction, so
 *    progress is visible while it runs. After each chunk, in one guarded
 *    transaction, the chunk's scores again and the run totals summed over
 *    every finished chunk (`usage` included, critic fix V2): totals only
 *    grow. The lease is checked between chunks. A paid run checks the
 *    balance again as it goes: the user may have spent it elsewhere
 *    meanwhile (the agent chat deducts from the balance without counting
 *    Jobs reservations). After each recorded job, once the usage the run
 *    reported costs more than the balance can still pay
 *    ({@link MatchRunWorker.stopWhenUnaffordable}), no further job of the
 *    chunk starts and the calls in flight are aborted; before each chunk
 *    after the first, when the balance no longer covers what the run used
 *    plus the next chunk's estimate ({@link MatchRunWorker.balanceCovers}),
 *    that chunk does not start. Either way the jobs not scored yet are
 *    skipped as `INSUFFICIENT_BALANCE`, as the start checks skip them, and
 *    the run completes with what it scored, charged for what it used up to
 *    the stop.
 * 3. Paid: charges once (`MatchRunSettlementService.chargeOnce`), then the
 *    compare-and-set to `completed`; its winner settles.
 *
 * A worker whose lease was lost (the run was recovered elsewhere, or
 * deleted) writes nothing more and stops before its next job or chunk. An
 * unexpected error marks the run `failed` with `INTERNAL`, and a paid run
 * is still charged for the usage it recorded.
 */
@Injectable()
export class MatchRunWorker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly matching: MatchingService,
    private readonly postings: JobPostingsService,
    private readonly writer: RunResultsWriter,
    private readonly settlement: MatchRunSettlementService,
    private readonly pricing: MatchPricingService,
    private readonly billing: JobsBillingService,
    private readonly userState: JobsUserStateService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Runs `run`, already claimed (`running`, with a lease) by this process.
   * Resolves when the run ended or this worker lost it; never rejects.
   */
  async execute(run: JobMatchRun): Promise<void> {
    const controller = new AbortController();
    const heartbeat = startHeartbeat(() => this.renewLease(run.id), {
      onLost: () => controller.abort(new RunLeaseLostError(run.id)),
      onError: (error) =>
        this.logger.warn(
          `Lease renewal of match run ${run.id} failed: ${errorMessage(error)}`,
        ),
    });

    try {
      await this.process(run, controller);
    } catch (error) {
      if (controller.signal.aborted) {
        this.logger.warn(
          `Match run ${run.id} stopped: its lease was lost (${errorMessage(error)})`,
        );
        return;
      }
      this.logger.error(
        `Match run ${run.id} failed: ${errorMessage(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      try {
        await this.finish(run, 'failed', 'INTERNAL');
      } catch (finishError) {
        this.logger.error(
          `Match run ${run.id} could not be marked failed; recovery will: ${errorMessage(finishError)}`,
        );
      }
    } finally {
      heartbeat.stop();
    }
  }

  private async process(
    run: JobMatchRun,
    controller: AbortController,
  ): Promise<void> {
    const check = await this.startCheck(run);
    if (check.kind === 'lost') {
      controller.abort(new RunLeaseLostError(run.id));
      this.logger.warn(
        `Match run ${run.id} stopped before it started: its lease was lost`,
      );
      return;
    }
    if (check.kind === 'stop') {
      this.logger.log(`Match run ${run.id} ends unscored: ${check.error}`);
      await this.finish(run, check.status, check.error);
      return;
    }

    const context: MatchRunContext = {
      run,
      postings: new Map(
        check.jobs.map((job) => [
          postingKey(job.posting.source, job.posting.external_id),
          job.posting,
        ]),
      ),
      contentHashes: new Map(
        check.jobs.map((job) => [job.posting.id, job.contentHash]),
      ),
      scoredPostings: new Set(),
      controller,
      skippedAtStart: check.skipped,
      profileChars: check.profileChars,
    };
    const totals: ChunkTotals = {
      scored: 0,
      failedIds: [],
      usage: [],
      cachedJobs: 0,
    };

    for (
      let start = 0;
      start < check.jobs.length;
      start += MAX_JOBS_PER_MATCH
    ) {
      controller.signal.throwIfAborted();
      const chunk = check.jobs.slice(start, start + MAX_JOBS_PER_MATCH);
      // The chunk's jobs the balance no longer pays for: all of them when
      // it does not cover the chunk, those left after a stop within it.
      let unaffordable: RunJob[] | null;
      if (start > 0 && !(await this.balanceCovers(context, totals, chunk))) {
        unaffordable = chunk;
      } else {
        const outcome = await this.scoreChunk(context, totals, chunk);
        if (!(await this.writeChunkFinal(context, outcome.result, totals))) {
          controller.abort(new RunLeaseLostError(run.id));
          this.logger.warn(
            `Match run ${run.id} stopped before a chunk's final write: its lease was lost`,
          );
          return;
        }
        unaffordable = outcome.unaffordable;
      }
      if (unaffordable) {
        const rest = [
          ...unaffordable,
          ...check.jobs.slice(start + MAX_JOBS_PER_MATCH),
        ];
        // A stop after the run's last job leaves nothing to skip.
        if (rest.length > 0) {
          if (!(await this.skipUnaffordable(context, totals, rest))) {
            controller.abort(new RunLeaseLostError(run.id));
            this.logger.warn(
              `Match run ${run.id} stopped before skipping what the balance no longer covers: its lease was lost`,
            );
            return;
          }
          this.logger.log(
            `Match run ${run.id} stops after ${check.jobs.length - rest.length} of ${check.jobs.length} job(s): the balance no longer covers the rest; ${rest.length} skipped as INSUFFICIENT_BALANCE`,
          );
        }
        break;
      }
    }

    if (!run.free) {
      await this.settlement.chargeOnce(run.id);
    }
    await this.finish(run, 'completed', null);
  }

  /**
   * The start checks (see the class comment). Their result (the skips they
   * add and a paid run's new estimate) is written with the lease guard
   * before any LLM call.
   */
  private async startCheck(run: JobMatchRun): Promise<StartCheck> {
    const userId = run.auth0_user_id;
    // The cost the user agreed to: the estimate when the run was queued
    // and, for a paid auto-score run, the auto-score limit as it is now.
    const costLimits: number[] = [];
    if (run.estimated_cost_cents !== null) {
      costLimits.push(run.estimated_cost_cents.toNumber());
    }
    if (run.origin === 'auto' && isAutoScoreRun(run)) {
      const settings = await this.scoreSettings(run);
      if (!settings.autoScore) {
        return { kind: 'stop', status: 'cancelled', error: 'AUTO_SCORE_OFF' };
      }
      // A free auto-score run costs nothing: the limit only bounds a paid one.
      if (!run.free) {
        costLimits.push(settings.limitCents);
      }
    }

    const [rows, states] = await Promise.all([
      this.postings.findByIds(run.posting_ids),
      this.prisma.userJobState.findMany({
        where: { auth0_user_id: userId, posting_id: { in: run.posting_ids } },
        select: {
          posting_id: true,
          custom_description: true,
          hidden_at: true,
        },
      }),
    ]);
    const postingById = new Map(rows.map((row) => [row.id, row]));
    const stateById = new Map(states.map((state) => [state.posting_id, state]));
    const serverResolved = isServerResolved(run);
    const skipped: Prisma.InputJsonValue[] = jsonArray(run.skipped);
    const candidates: Array<{
      posting: JobPosting;
      custom_description: string | null;
    }> = [];
    for (const postingId of run.posting_ids) {
      const posting = postingById.get(postingId);
      const state = stateById.get(postingId);
      if (!posting || !state) {
        skipped.push(skippedJson({ postingId, reason: 'NOT_FOUND' }));
      } else if (
        serverResolved &&
        state.hidden_at !== null &&
        state.hidden_at.getTime() >= run.created_at.getTime()
      ) {
        skipped.push(skippedJson({ postingId, reason: 'HIDDEN' }));
      } else if (
        !isScorable({ posting, custom_description: state.custom_description })
      ) {
        skipped.push(skippedJson({ postingId, reason: 'SHORT_DESCRIPTION' }));
      } else {
        candidates.push({
          posting,
          custom_description: state.custom_description,
        });
      }
    }

    let scored = candidates;
    /** Nothing affordable is left: the run fails with `shortBy`. */
    let stopped = false;
    let estimate: number | null = null;
    let shortBy: Extract<
      SkippedPostingReason,
      'INSUFFICIENT_BALANCE' | 'COST_LIMIT'
    > = 'INSUFFICIENT_BALANCE';
    /** `candidates` priced, in the same order (a paid run only). */
    let priced: PricedJob[] = [];
    let profileChars: number | null = null;
    if (!run.free && candidates.length > 0) {
      [priced, profileChars] = await Promise.all([
        this.pricing.price(
          candidates.map((candidate) => ({
            posting_id: candidate.posting.id,
            ...candidate,
          })),
        ),
        this.pricing.profileChars(userId),
      ]);
      const available = await this.availableCents(run);
      const costLimit = Math.min(...costLimits);
      shortBy = costLimit < available ? 'COST_LIMIT' : 'INSUFFICIENT_BALANCE';
      const prefix = this.billing.largestAffordablePrefix(
        priced,
        Math.min(available, costLimit),
        priced.length,
        { profileChars },
      );
      if (prefix.jobs === 0) {
        stopped = true;
      }
      scored = candidates.slice(0, prefix.jobs);
      estimate = prefix.costCents;
      for (const candidate of candidates.slice(prefix.jobs)) {
        skipped.push(
          skippedJson({ postingId: candidate.posting.id, reason: shortBy }),
        );
      }
    }

    // One guarded statement: written only while this worker owns the run.
    const now = new Date();
    const guard = await this.prisma.jobMatchRun.updateMany({
      where: { id: run.id, ...leaseHeld(now) },
      data: {
        lease_expires_at: leaseExpiry(now),
        skipped,
        ...(estimate === null ? {} : { estimated_cost_cents: estimate }),
      },
    });
    if (guard.count === 0) {
      return { kind: 'lost' };
    }
    if (stopped) {
      return { kind: 'stop', status: 'failed', error: shortBy };
    }
    return {
      kind: 'score',
      skipped,
      profileChars,
      // `scored` is a prefix of `candidates`, so `priced` lines up with it.
      jobs: scored.map(({ posting, custom_description }, index) => ({
        posting,
        listing: listingForUser(posting, custom_description),
        contentHash: contentHashForUser(posting, custom_description),
        cached: priced[index]?.cached ?? false,
      })),
    };
  }

  /**
   * What the user's balance can still pay for `run`: the balance minus
   * what the others hold ({@link othersHoldCents}), never below 0. The
   * holds are read before the balance, so a run charged between the reads
   * is counted twice (its hold and its charge), never missed.
   */
  private async availableCents(run: JobMatchRun): Promise<number> {
    const held = await this.othersHoldCents(run);
    return Math.max(
      0,
      (await this.billing.getBalanceCents(run.auth0_user_id)) - held,
    );
  }

  /**
   * What the running run of the other lane and the paid runs that ended
   * uncharged hold on the user's balance (`JobsUserStateService.heldCents`).
   * Only the running run of the other lane can be charged before `run`
   * ends; queued runs start after it. `run`'s own reservation is not
   * counted: it is what the balance left is checked against.
   */
  private async othersHoldCents(run: JobMatchRun): Promise<number> {
    const userId = run.auth0_user_id;
    const others = (
      await this.userState.activeRuns(this.prisma, userId)
    ).filter((other) => other.lane !== run.lane && other.status === 'running');
    return this.userState.heldCents(this.prisma, userId, others);
  }

  /**
   * Whether a paid run can afford its next chunk: the balance available to
   * it now ({@link availableCents}, as the start checks read it) covers the
   * usage it recorded so far (`JobsBillingService.usageCostCents`, the cost
   * its charge sums) plus `chunk`'s estimate
   * (`JobsBillingService.estimateRunCostCents`, priced as the start checks
   * priced it). The run is charged only when it ends, so the balance still
   * holds what it used. A free run is never checked (always true).
   */
  private async balanceCovers(
    context: MatchRunContext,
    totals: ChunkTotals,
    chunk: readonly PricedJob[],
  ): Promise<boolean> {
    const { run, profileChars } = context;
    if (run.free || profileChars === null) {
      return true;
    }
    const usedCents = this.billing.usageCostCents(totals.usage);
    const nextCents = this.billing.estimateRunCostCents(chunk, {
      profileChars,
    });
    const available = await this.availableCents(run);
    const covered = new Prisma.Decimal(usedCents)
      .plus(nextCents)
      .lessThanOrEqualTo(available);
    if (!covered) {
      this.logger.log(
        `Match run ${run.id}: ${available} cents available, below the ${usedCents} cents used plus the ${nextCents} cents of its next chunk`,
      );
    }
    return covered;
  }

  /**
   * After each job of a paid run's chunk was recorded: aborts `stop` once
   * the usage the run reported so far (the finished chunks' `totals` plus
   * `chunkUsage`, priced by `JobsBillingService.usageCostCents` as
   * {@link balanceCovers} prices it) costs more than the balance can still
   * pay it (the balance minus {@link othersHoldCents}), so no further job
   * of the chunk starts ({@link scoreChunk}). A free run, a run already
   * stopped and a run whose lease was lost read nothing, and a lease lost
   * during the reads stops nothing (the lost lease ends the run). A failed
   * read is logged and leaves the run going: the next job's check reads
   * again.
   *
   * Each check runs in the chunk's write chain, which every runner waits
   * on, so it reads the balance only (one read per finished job, none per
   * model call): the holds are read by the chunk's first check and kept
   * in `held` for the chunk, before the balance as {@link availableCents}
   * reads them. Within a chunk a held run may be charged: its charge is
   * then in the balance while its kept hold still counts, which only makes
   * the balance left look smaller, and before stopping the holds are read
   * again (and kept), so a stop never rests on a hold that is gone. A run
   * of the other lane that starts within the chunk is counted from the
   * next chunk's checks on; its own start checks kept this run's
   * reservation out of what it may spend.
   */
  private async stopWhenUnaffordable(
    context: MatchRunContext,
    totals: ChunkTotals,
    chunkUsage: readonly TokenUsage[],
    stop: AbortController,
    held: { cents: number | null },
  ): Promise<void> {
    const { run, profileChars } = context;
    if (
      run.free ||
      profileChars === null ||
      stop.signal.aborted ||
      context.controller.signal.aborted
    ) {
      return;
    }
    try {
      const usedCents = this.billing.usageCostCents([
        ...totals.usage,
        ...chunkUsage,
      ]);
      held.cents ??= await this.othersHoldCents(run);
      const balance = await this.billing.getBalanceCents(run.auth0_user_id);
      let available = Math.max(0, balance - held.cents);
      if (new Prisma.Decimal(usedCents).greaterThan(available)) {
        // A hold kept since an earlier check may be gone: read them again,
        // then the balance, in the order {@link availableCents} reads them.
        held.cents = await this.othersHoldCents(run);
        available = Math.max(
          0,
          (await this.billing.getBalanceCents(run.auth0_user_id)) - held.cents,
        );
      }
      // A lease lost during the reads ends the run as lost, not as a stop.
      if (context.controller.signal.aborted) {
        return;
      }
      if (new Prisma.Decimal(usedCents).greaterThan(available)) {
        this.logger.log(
          `Match run ${run.id}: ${available} cents available, below the ${usedCents} cents it used; no further job of this chunk starts`,
        );
        stop.abort();
      }
    } catch (error) {
      this.logger.warn(
        `Match run ${run.id}: could not check the balance after a job: ${errorMessage(error)}`,
      );
    }
  }

  /**
   * Skips `rest` (the jobs not scored yet) as `INSUFFICIENT_BALANCE` once
   * the balance no longer covers them ({@link balanceCovers},
   * {@link stopWhenUnaffordable}), in one
   * statement written only while this worker owns the run, after the skips
   * of the start checks and of the finished chunks.
   *
   * @returns false when the lease was lost (nothing written)
   */
  private async skipUnaffordable(
    context: MatchRunContext,
    totals: ChunkTotals,
    rest: readonly RunJob[],
  ): Promise<boolean> {
    const { run } = context;
    const now = new Date();
    const guard = await this.prisma.jobMatchRun.updateMany({
      where: { id: run.id, ...leaseHeld(now) },
      data: {
        lease_expires_at: leaseExpiry(now),
        skipped: [
          ...context.skippedAtStart,
          ...totals.failedIds.map((postingId) =>
            skippedJson({ postingId, reason: 'EXTRACTION_FAILED' }),
          ),
          ...rest.map((job) =>
            skippedJson({
              postingId: job.posting.id,
              reason: 'INSUFFICIENT_BALANCE',
            }),
          ),
        ],
      },
    });
    return guard.count > 0;
  }

  /** The user's scoring settings now (the defaults without a row). */
  private async scoreSettings(run: JobMatchRun): Promise<ScoreSettings> {
    return toScoreSettings(
      await this.prisma.jobsUserSettings.findUnique({
        where: { auth0_user_id: run.auth0_user_id },
        select: {
          auto_score: true,
          auto_score_limit_cents: true,
          score_settings_updated_at: true,
        },
      }),
    );
  }

  /**
   * `matchJobs` over one chunk, recording each job as it is evaluated and,
   * for a paid run, checking the balance after each recorded job
   * ({@link stopWhenUnaffordable}). A balance stop aborts the chunk's own
   * signal, which `matchJobs` gets with the run's: no further job starts,
   * and the model calls in flight are aborted (the matcher passes its
   * signal to every call; it cannot let them finish without starting the
   * next job), so a job in flight ends unscored unless its score came back
   * first, with the tokens of the calls that returned. `matchJobs` then
   * rejects with the stop's reason, and the outcome is summed from the
   * reported jobs instead: the scored ones, the failed ones reported
   * before the stop, and every reported usage entry, which the run is
   * charged for. A rejection for any other reason (a lost lease included)
   * is rethrown.
   */
  private async scoreChunk(
    context: MatchRunContext,
    totals: ChunkTotals,
    chunk: RunJob[],
  ): Promise<ChunkOutcome> {
    const { run } = context;
    const stop = new AbortController();
    /** The holds the chunk's balance checks subtract, read by the first. */
    const held: { cents: number | null } = { cents: null };
    /** The reported jobs a stop left counted: scored, or failed before it. */
    const reported: JobEvaluatedEvent[] = [];
    /** Every reported usage entry, the jobs the stop aborted included. */
    const chunkUsage: TokenUsage[] = [];
    // Events are written one at a time, in completion order. A failed event
    // write is logged; the chunk's final write reconciles the totals.
    let writes = Promise.resolve();
    let result: MatchJobsResult | null = null;
    try {
      result = await this.matching.matchJobs(
        run.auth0_user_id,
        chunk.map((job) => job.listing),
        {
          signal: AbortSignal.any([context.controller.signal, stop.signal]),
          // A card scored on its own overtakes the extractions of bulk runs.
          priority: run.lane === 'single' ? 'high' : 'normal',
          onJobEvaluated: (event) => {
            // Unscored once the stop aborted it: skipped as the jobs never
            // started are, not failed.
            const stopped = stop.signal.aborted && !event.score;
            if (!stopped) {
              reported.push(event);
            }
            chunkUsage.push(...event.usage);
            writes = writes
              .then(() => this.recordEvaluation(context, event, stopped))
              .catch((error: unknown) =>
                this.logger.error(
                  `Match run ${run.id}: could not record job ${event.job.id}: ${errorMessage(error)}`,
                  error instanceof Error ? error.stack : undefined,
                ),
              )
              .then(() =>
                this.stopWhenUnaffordable(
                  context,
                  totals,
                  chunkUsage,
                  stop,
                  held,
                ),
              );
            return writes;
          },
        },
      );
    } catch (error) {
      if (!stop.signal.aborted || error !== stop.signal.reason) {
        throw error;
      }
    }
    await writes;
    if (result && !stop.signal.aborted) {
      return { result, unaffordable: null };
    }
    // Stopped: every job's hook ran before `matchJobs` settled.
    const matches = reported.flatMap((event) =>
      event.score ? [event.score] : [],
    );
    const cachedJobs = reported.filter(
      (event) => event.score && event.fromCache,
    ).length;
    const counted = new Set(
      reported.map((event) => postingKey(event.job.source, event.job.id)),
    );
    return {
      result: {
        matches,
        failed: reported.flatMap((event) => (event.score ? [] : [event.job])),
        usage: chunkUsage,
        cachedJobs,
        extractedJobs: matches.length - cachedJobs,
      },
      unaffordable: chunk.filter(
        (job) =>
          !counted.has(postingKey(job.posting.source, job.posting.external_id)),
      ),
    };
  }

  /**
   * Writes one evaluated job: its score and, when that write updated the
   * row, the `scored` increment, or an `EXTRACTION_FAILED` skip (not for a
   * job a balance stop aborted, `stopped`: it is skipped with the jobs the
   * stop left), plus its usage, all after the lease guard in one
   * transaction. A lost lease aborts the run instead.
   */
  private async recordEvaluation(
    context: MatchRunContext,
    event: JobEvaluatedEvent,
    stopped: boolean,
  ): Promise<void> {
    const { run } = context;
    const posting = context.postings.get(
      postingKey(event.job.source, event.job.id),
    );
    if (!posting) {
      return;
    }

    const now = new Date();
    let written = false;
    const owned = await this.prisma.$transaction(async (tx) => {
      const guard = await tx.jobMatchRun.updateMany({
        where: { id: run.id, ...leaseHeld(now) },
        data: { lease_expires_at: leaseExpiry(now) },
      });
      if (guard.count === 0) {
        return false;
      }

      written = event.score
        ? await this.writeScore(tx, context, posting, event.score, now)
        : false;
      const failed = !event.score && !stopped;

      if (written || event.usage.length > 0 || failed) {
        const current = await tx.jobMatchRun.findUniqueOrThrow({
          where: { id: run.id },
          select: { usage: true, skipped: true },
        });
        const data: Prisma.JobMatchRunUpdateInput = written
          ? { scored: { increment: 1 } }
          : {};
        if (event.usage.length > 0) {
          data.usage = [
            ...jsonArray(current.usage),
            ...event.usage.map(toUsageJson),
          ];
        }
        if (failed) {
          data.skipped = [
            ...jsonArray(current.skipped),
            skippedJson({ postingId: posting.id, reason: 'EXTRACTION_FAILED' }),
          ];
        }
        await tx.jobMatchRun.update({ where: { id: run.id }, data });
      }
      return true;
    });

    if (!owned) {
      context.controller.abort(new RunLeaseLostError(run.id));
    } else if (written) {
      context.scoredPostings.add(posting.id);
    }
  }

  /**
   * After a chunk's `matchJobs` returned: its scores (again, which
   * reconciles a job write that failed) and the run totals summed over
   * every finished chunk (`totals`, updated here). `scored`, `skipped`
   * and `usage` are
   * recomputed, which reconciles any event write that failed; they only
   * grow.
   *
   * @returns false when the lease was lost (nothing written)
   */
  private async writeChunkFinal(
    context: MatchRunContext,
    result: MatchJobsResult,
    totals: ChunkTotals,
  ): Promise<boolean> {
    const { run } = context;
    const now = new Date();
    // The postings a score write updated, this chunk's final writes added
    // below.
    const scoredPostings = new Set(context.scoredPostings);
    const next: ChunkTotals = {
      scored: totals.scored,
      failedIds: [
        ...totals.failedIds,
        ...result.failed.flatMap((job) => {
          const posting = context.postings.get(postingKey(job.source, job.id));
          return posting ? [posting.id] : [];
        }),
      ],
      usage: [...totals.usage, ...result.usage],
      cachedJobs: totals.cachedJobs + result.cachedJobs,
    };

    const owned = await this.prisma.$transaction(
      async (tx) => {
        const guard = await tx.jobMatchRun.updateMany({
          where: { id: run.id, ...leaseHeld(now) },
          data: { lease_expires_at: leaseExpiry(now) },
        });
        if (guard.count === 0) {
          return false;
        }

        for (const match of result.matches) {
          const posting = context.postings.get(
            postingKey(match.source, match.jobId),
          );
          if (
            posting &&
            (await this.writeScore(tx, context, posting, match, now))
          ) {
            scoredPostings.add(posting.id);
          }
        }
        next.scored = scoredPostings.size;

        // Token totals are reported for free runs too; a paid run's charge
        // rewrites them with the same sums.
        await tx.jobMatchRun.update({
          where: { id: run.id },
          data: {
            scored: next.scored,
            skipped: [
              ...context.skippedAtStart,
              ...next.failedIds.map((postingId) =>
                skippedJson({ postingId, reason: 'EXTRACTION_FAILED' }),
              ),
            ],
            usage: next.usage.map(toUsageJson),
            cached_jobs: next.cachedJobs,
            prompt_tokens: sumTokens(next.usage, 'promptTokens'),
            completion_tokens: sumTokens(next.usage, 'completionTokens'),
          },
        });
        return true;
      },
      { timeout: RUN_WRITE_TX_TIMEOUT_MS },
    );
    if (owned) {
      Object.assign(totals, next);
      context.scoredPostings = scoredPostings;
    }
    return owned;
  }

  private writeScore(
    tx: Prisma.TransactionClient,
    context: MatchRunContext,
    posting: JobPosting,
    score: JobMatchScore,
    scoredAt: Date,
  ): Promise<boolean> {
    return this.writer.writeScore(
      tx,
      context.run.auth0_user_id,
      posting.id,
      score,
      {
        contentHash:
          context.contentHashes.get(posting.id) ?? posting.content_hash,
        scoredAt,
      },
    );
  }

  /**
   * Compare-and-set from `running` to a terminal status. Only the caller
   * that won it settles (`MatchRunSettlementService.settleEnded`): the
   * free-claim rule for a free run, the charge of its recorded usage for a
   * paid one (already made for a completed run, so a no-op then).
   */
  private async finish(
    run: JobMatchRun,
    status: Extract<MatchRunStatus, 'completed' | 'failed' | 'cancelled'>,
    error: MatchRunErrorCode | null,
  ): Promise<void> {
    const won = await this.prisma.jobMatchRun.updateMany({
      where: { id: run.id, status: 'running' },
      data: {
        status,
        error,
        finished_at: new Date(),
        lease_expires_at: null,
      },
    });
    if (won.count === 1) {
      await this.settlement.settleEnded(run);
    }
  }

  private async renewLease(runId: string): Promise<number> {
    const now = new Date();
    const renewed = await this.prisma.jobMatchRun.updateMany({
      where: { id: runId, ...leaseHeld(now) },
      data: { lease_expires_at: leaseExpiry(now) },
    });
    return renewed.count;
  }
}

/** A stored JSON array's items; `[]` when the value is not an array. */
function jsonArray(value: Prisma.JsonValue): Prisma.InputJsonValue[] {
  // A stored non-null JSON value is valid input JSON.
  return Array.isArray(value)
    ? (value.filter((item) => item !== null) as Prisma.InputJsonValue[])
    : [];
}

function sumTokens(
  usages: TokenUsage[],
  key: 'promptTokens' | 'completionTokens',
): number {
  return usages.reduce((total, usage) => total + usage[key], 0);
}

function skippedJson(skipped: SkippedPostingDto): Prisma.InputJsonObject {
  return { postingId: skipped.postingId, reason: skipped.reason };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
