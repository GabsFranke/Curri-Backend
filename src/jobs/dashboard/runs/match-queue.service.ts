import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { type JobMatchRun, Prisma } from '@prisma/client';
import { InsufficientFundsException } from '../../../billing/billing.service';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import {
  descriptionTooShortError,
  jobNotFoundError,
  jobsHttpError,
  profileEmptyError,
  runNotFound,
} from '../../dto/jobs-http-errors';
import { isUniqueViolation } from '../../shared/postings/job-postings.service';
import { isScorable } from '../core/custom-description.util';
import {
  MAX_ACTIVE_JOBS_PER_USER,
  MAX_ACTIVE_RUNS_PER_USER,
  MAX_JOBS_PER_RUN,
  PROFILE_SECTIONS_REQUIRED,
  QUEUE_MAX_WAIT_MS,
  SINGLE_LANE_COALESCE_MAX,
} from '../core/jobs-dashboard.constants';
import { JobsBillingService } from '../jobs-billing.service';
import { toScoreSettings } from '../settings/score-settings.util';
import {
  type ActiveMatchRun,
  JobsUserStateService,
  pendingPostings,
  scoredByRun,
} from '../jobs-user-state.service';
import {
  ACTIVE_RUN_STATUSES,
  type AutoScoreSkipReason,
  type AutoScoreStoppedBy,
  type MatchRunErrorCode,
  type MatchRunLane,
} from './dto/runs.dto';
import {
  MatchPricingService,
  type PricedPosting,
} from './match-pricing.service';
import { MatchRunSettlementService } from './match-run-settlement.service';
import { MatchRunWorker } from './match-run.worker';
import { JobRunScheduler } from './job-run.scheduler';
import { isAutoScoreRun } from './match-run-usage';
import { leaseExpiry, queuedLeaseExpiry } from './run-lease';
import type { SelectedState } from './score-selection.resolver';

/** What {@link MatchQueueService.enqueue} queues. */
export interface EnqueueInput {
  /** `manual`: the Score dialog. */
  origin: 'manual';
  /** The selected postings in run order, from `ScoreSelectionResolver`. */
  states: SelectedState[];
  /** Requested ids not in the feed: stored as `NOT_FOUND` skips. */
  notFound: string[];
  /** Selected postings already pending when the selection was resolved. */
  queuedIds: string[];
  /** How many selected postings were pending then (`queuedIds` and more). */
  alreadyQueued: number;
  /** How many selected postings were left out as not scorable (for the refusal when none is left). */
  unscorable?: number;
  /** The selection as requested, stored for audit. */
  selection: Prisma.InputJsonObject;
  /**
   * Free scores the user had left before the lock (the selection was
   * capped at that many); 0 when the run looked paid.
   */
  freeLeft: number;
  /** Only run free; never fall back to a paid run. */
  expectFree?: boolean;
  /** The estimate the user agreed to (409 `ESTIMATE_CHANGED` above it). */
  maxCostCents?: number;
}

/**
 * A search run's auto-score candidates as of the lock: its rows,
 * classified before the lock, checked again in the lock's transaction (see
 * {@link AutoEnqueueInput.readCandidates}).
 */
export interface AutoCandidates {
  /** Scorable candidates, pending in the user's runs or not. */
  candidates: number;
  /** Of `candidates`, those pending in the user's runs. */
  inOtherRuns: number;
  /**
   * Candidate rows not scorable (only a short description, or too little
   * description), pending or not.
   */
  unscorable: number;
  /**
   * The first scorable candidates not pending, in relevance order, priced
   * (at most the `take` asked for).
   */
  jobs: PricedPosting[];
}

/** What {@link MatchQueueService.enqueueAuto} packs into an auto-score run. */
export interface AutoEnqueueInput {
  /** The search run whose results these are. */
  searchRunId: string;
  /** The limit snapshotted when the search started (consent). */
  limitAtStartCents: number;
  /**
   * The candidates as of the lock, in its transaction (`tx`). The search
   * run's rows were read and classified scorable or not before the lock
   * (`AutoScoreService.classifyRows`); this checks them again with light
   * queries (the rows still among the search's results, every posting of
   * `pendingIds` counted as pending), and reads whole and prices only the
   * at most `take` jobs kept.
   */
  readCandidates: (
    tx: Prisma.TransactionClient,
    pendingIds: ReadonlySet<string>,
    take: number,
  ) => Promise<AutoCandidates>;
  /** Stored on the run for audit. */
  selection: Prisma.InputJsonObject;
}

/**
 * {@link MatchQueueService.enqueueAuto}'s decision. The counts add up:
 * `candidates = inOtherRuns + queued + ` the scorable candidates left.
 */
export interface AutoEnqueueDecision {
  /** The queued run; null when skipped. */
  run: JobMatchRun | null;
  skipReason: AutoScoreSkipReason | null;
  /** The limit applied: the lower of the snapshot and the current one. */
  limitCents: number;
  candidates: number;
  inOtherRuns: number;
  unscorable: number;
  queued: number;
  stoppedBy: AutoScoreStoppedBy | null;
  estimatedCostCents: number;
  requiredCents: number | null;
  balanceCents: number | null;
  availableCents: number | null;
}

/** A queued run and its 1-based position in its lane. */
export interface QueuedRun {
  run: JobMatchRun;
  queuePosition: number | null;
}

/** {@link MatchQueueService.scoreCard}'s answer. */
export interface CardScore extends QueuedRun {
  /** `queued`: waits in `run`; `scoring`: `run` is running and scores it. */
  scoring: 'queued' | 'scoring';
}

/** 409 `MATCH_QUEUE_FULL`. */
export function matchQueueFull(): HttpException {
  return jobsHttpError(
    'MATCH_QUEUE_FULL',
    HttpStatus.CONFLICT,
    'Too many scoring requests are waiting. Try again when some finish.',
    { maxRuns: MAX_ACTIVE_RUNS_PER_USER, maxJobs: MAX_ACTIVE_JOBS_PER_USER },
  );
}

/** 409 `FREE_MATCH_UNAVAILABLE`. */
export function freeMatchUnavailable(message: string): HttpException {
  return jobsHttpError('FREE_MATCH_UNAVAILABLE', HttpStatus.CONFLICT, message);
}

/** The message of a free request made with no free score left. */
export const NO_FREE_SCORES_LEFT = 'No free scores are left.';

/** Whether `active` leaves room for another run with `jobs` postings. */
function queueHasRoom(
  active: readonly ActiveMatchRun[],
  pendingCount: number,
  newRuns: number,
  jobs: number,
): boolean {
  return (
    active.length + newRuns <= MAX_ACTIVE_RUNS_PER_USER &&
    pendingCount + jobs <= MAX_ACTIVE_JOBS_PER_USER
  );
}

/**
 * The per-user match run queue (FIFO per lane; at most one running run per
 * user and lane, enforced by `job_match_runs_one_running_per_lane`).
 *
 * Every enqueue (Score dialog, auto-score, card click) decides in ONE
 * transaction under the billed-operation lock: the postings already pending
 * in the user's active runs are taken out (they are never queued twice),
 * the queue caps, the free scores (a run is free while any are left, and
 * takes one per job), the balance net of the reservations of active paid
 * runs, then the insert. A queued run can be claimed as soon as
 * it commits, so everything that decides how it runs commits with it.
 *
 * Any process pumps a lane: claims its oldest queued run by
 * compare-and-set and executes it ({@link MatchRunWorker.execute}), then
 * the next. Pumps start after an enqueue, after recovery, and from the
 * queue sweeper.
 */
@Injectable()
export class MatchQueueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userState: JobsUserStateService,
    private readonly billing: JobsBillingService,
    private readonly pricing: MatchPricingService,
    private readonly settlement: MatchRunSettlementService,
    private readonly worker: MatchRunWorker,
    private readonly scheduler: JobRunScheduler,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Queues a bulk-lane run of `input.states` and schedules the lane's pump.
   * Under the lock, in order:
   * 1. Postings pending in the user's active runs are left out; none left
   *    is 409 `NOTHING_TO_SCORE` (`details.alreadyQueued`, and
   *    `details.runId` when one run holds them all; `details.unscorable`
   *    when the selection left out postings that cannot be scored).
   * 2. 409 `MATCH_QUEUE_FULL` above 20 active runs or 500 pending postings.
   * 3. Free (free scores were left before the lock, `freeLeft`): the
   *    free scores left are read again under the lock. While any are left,
   *    409 `ESTIMATE_CHANGED` (`details.estimatedCostCents` 0) when the
   *    user agreed to a paid estimate (`maxCostCents` above 0); otherwise
   *    the run is free, holds the first postings up to the free scores
   *    left (the rest of the selection is not queued) and takes one free
   *    score per posting in this transaction. None left: 409
   *    `FREE_MATCH_UNAVAILABLE` with `expectFree`, else the run is paid.
   * 4. Paid: 409 `ESTIMATE_CHANGED` (`details.estimatedCostCents`) when the
   *    estimate is above `maxCostCents`; 402 when it is above the balance
   *    minus the reservations of the user's active paid runs.
   * 5. Inserts the queued run (no lease) with its reservation.
   */
  async enqueue(userId: string, input: EnqueueInput): Promise<QueuedRun> {
    const [priced, profileChars] = await Promise.all([
      this.pricing.price(input.states),
      this.pricing.profileChars(userId),
    ]);
    const queued = await this.userState.withBilledOperationLock(
      userId,
      async (tx) => {
        const active = await this.userState.activeRuns(tx, userId);
        const pending = pendingPostings(active);
        const jobs = priced.filter((job) => !pending.has(job.postingId));
        if (jobs.length === 0) {
          throw nothingToScore(
            input.alreadyQueued + priced.length,
            soleHolder(
              [...input.queuedIds, ...priced.map((job) => job.postingId)],
              pending,
            ),
            input.unscorable ?? 0,
          );
        }
        if (!queueHasRoom(active, pending.size, 1, jobs.length)) {
          throw matchQueueFull();
        }

        let free = false;
        let queuedJobs = jobs;
        if (input.freeLeft > 0) {
          const left = await this.userState.freeScoresLeft(userId, tx);
          if (left > 0) {
            // The estimate the user agreed to was paid; it is free now.
            if ((input.maxCostCents ?? 0) > 0) {
              throw estimateChanged(0);
            }
            queuedJobs = jobs.slice(0, left);
            free = await this.userState.takeFreeScoresTx(
              tx,
              userId,
              queuedJobs.length,
            );
            if (!free) {
              queuedJobs = jobs;
            }
          }
        }
        if (!free && input.expectFree) {
          throw freeMatchUnavailable(NO_FREE_SCORES_LEFT);
        }

        let estimate: number | null = null;
        if (!free) {
          estimate = this.billing.estimateRunCostCents(jobs, { profileChars });
          if (
            input.maxCostCents !== undefined &&
            estimate > input.maxCostCents
          ) {
            throw estimateChanged(estimate);
          }
          await this.assertAvailable(tx, userId, active, estimate);
        }

        const run = await tx.jobMatchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'queued',
            origin: input.origin,
            lane: 'bulk',
            posting_ids: queuedJobs.map((job) => job.postingId),
            total: queuedJobs.length,
            skipped: input.notFound.map((postingId) => ({
              postingId,
              reason: 'NOT_FOUND',
            })),
            free,
            estimated_cost_cents: estimate,
            selection: input.selection,
            lease_expires_at: queuedLeaseExpiry(),
          },
        });
        return { run, queuePosition: queuedInLane(active, 'bulk') + 1 };
      },
    );
    this.schedulePump(userId, 'bulk');
    return queued;
  }

  /**
   * Queues a search run's auto-score run, packed instead of refused: free
   * while the user has free scores left, else paid. Under the lock, in
   * order:
   * 0. The search run's auto-score run, when one exists already (a second
   *    call for it: a zombie worker after a lost lease), is returned as it
   *    is, counted as all there is (`candidates = queued`), before any free
   *    score is taken or run inserted: the unique index
   *    `job_match_runs_search_run_id_free_key` is on (search_run_id, free),
   *    so it alone would let a paid run follow a free one.
   * 1. The scoring settings are read again: the limit applied is the lower
   *    of the snapshot and the current one (withdrawn or lowered consent
   *    wins).
   * 2. The candidates, classified before the lock, are checked again and
   *    counted in the same transaction (`readCandidates`: light queries,
   *    and only the jobs kept read whole and priced), those pending in the
   *    user's runs as `inOtherRuns`, so the counts add up.
   * 3. Auto-score turned off since the search started skips (`disabled`);
   *    no candidate left skips (`no_candidates`), a full queue too
   *    (`queue_full`).
   * 4. Free scores left: a free run of the first candidates, as many as
   *    there are free scores left (at most 200, and the room left under
   *    the 500-posting cap), taking one free score each; it costs nothing,
   *    so the limit and the balance do not apply, and the candidates left
   *    are offered as "score the rest" (`stoppedBy` null).
   * 5. Otherwise the largest prefix (same caps) whose estimate fits
   *    min(limit, balance minus what the paid runs hold). None:
   *    `limit_too_low` when the first job alone is over the limit, else
   *    `insufficient_balance`, with that job's estimate. A shorter prefix
   *    says what stopped it (`stoppedBy`).
   * 6. Inserts the queued run, a paid one with that estimate as its
   *    reservation.
   * A second insert of the same kind for the same search run that still
   * gets through hits that index, and gets the existing run the same way.
   */
  async enqueueAuto(
    userId: string,
    input: AutoEnqueueInput,
  ): Promise<AutoEnqueueDecision> {
    const profileChars = await this.pricing.profileChars(userId);
    let decision: AutoEnqueueDecision;
    try {
      decision = await this.userState.withBilledOperationLock(
        userId,
        async (tx) => {
          const existing = await autoScoreRunOf(tx, input.searchRunId);
          if (existing) {
            return existingAutoDecision(existing, input.limitAtStartCents);
          }
          const settings = toScoreSettings(
            await tx.jobsUserSettings.findUnique({
              where: { auth0_user_id: userId },
              select: {
                auto_score: true,
                auto_score_limit_cents: true,
                score_settings_updated_at: true,
              },
            }),
          );
          const limitCents = Math.min(
            input.limitAtStartCents,
            settings.limitCents,
          );
          const active = await this.userState.activeRuns(tx, userId);
          const pending = pendingPostings(active);
          const maxJobs = Math.max(
            0,
            Math.min(MAX_JOBS_PER_RUN, MAX_ACTIVE_JOBS_PER_USER - pending.size),
          );
          // One more job than fits, to tell what stopped the prefix.
          const read = await input.readCandidates(
            tx,
            new Set(pending.keys()),
            maxJobs + 1,
          );
          const counts = {
            candidates: read.candidates,
            inOtherRuns: read.inOtherRuns,
            unscorable: read.unscorable,
          };
          const skipped = (
            skipReason: AutoScoreSkipReason,
            more: Partial<AutoEnqueueDecision> = {},
          ): AutoEnqueueDecision => ({
            run: null,
            skipReason,
            limitCents,
            ...counts,
            queued: 0,
            stoppedBy: null,
            estimatedCostCents: 0,
            requiredCents: null,
            balanceCents: null,
            availableCents: null,
            ...more,
          });
          if (!settings.autoScore) {
            return skipped('disabled');
          }
          const jobs = read.jobs;
          if (jobs.length === 0) {
            return skipped('no_candidates');
          }
          if (!queueHasRoom(active, pending.size, 1, 1)) {
            return skipped('queue_full');
          }

          const freeLeft = await this.userState.freeScoresLeft(userId, tx);
          if (freeLeft > 0) {
            const queuedJobs = jobs.slice(0, Math.min(freeLeft, maxJobs));
            if (
              await this.userState.takeFreeScoresTx(
                tx,
                userId,
                queuedJobs.length,
              )
            ) {
              const run = await tx.jobMatchRun.create({
                data: {
                  auth0_user_id: userId,
                  status: 'queued',
                  origin: 'auto',
                  lane: 'bulk',
                  posting_ids: queuedJobs.map((job) => job.postingId),
                  total: queuedJobs.length,
                  free: true,
                  estimated_cost_cents: null,
                  selection: input.selection,
                  search_run_id: input.searchRunId,
                  lease_expires_at: queuedLeaseExpiry(),
                },
              });
              return {
                run,
                skipReason: null,
                limitCents,
                ...counts,
                queued: queuedJobs.length,
                stoppedBy: null,
                estimatedCostCents: 0,
                requiredCents: null,
                balanceCents: null,
                availableCents: null,
              };
            }
          }

          const balanceCents = await this.billing.getBalanceCents(userId, tx);
          const availableCents = new Prisma.Decimal(balanceCents)
            .minus(await this.userState.heldCents(tx, userId, active))
            .toDecimalPlaces(4)
            .toNumber();
          const budget = Math.min(limitCents, availableCents);
          const prefix = this.billing.largestAffordablePrefix(
            jobs,
            budget,
            maxJobs,
            { profileChars },
          );
          const amounts = {
            balanceCents,
            availableCents: Math.max(0, availableCents),
          };
          if (prefix.jobs === 0) {
            const requiredCents = this.billing.estimateRunCostCents(
              jobs.slice(0, 1),
              { profileChars },
            );
            return skipped(
              requiredCents > limitCents
                ? 'limit_too_low'
                : 'insufficient_balance',
              { ...amounts, requiredCents },
            );
          }

          // `jobs` holds the job after a shorter prefix (one more was read).
          let stoppedBy: AutoScoreStoppedBy | null = null;
          if (prefix.jobs < jobs.length) {
            const nextFits =
              this.billing.estimateRunCostCents(
                jobs.slice(0, prefix.jobs + 1),
                { profileChars },
              ) <= budget;
            stoppedBy =
              prefix.jobs === maxJobs && nextFits
                ? maxJobs < MAX_JOBS_PER_RUN
                  ? 'queue_cap'
                  : 'job_cap'
                : limitCents <= availableCents
                  ? 'cost_limit'
                  : 'balance';
          }
          const run = await tx.jobMatchRun.create({
            data: {
              auth0_user_id: userId,
              status: 'queued',
              origin: 'auto',
              lane: 'bulk',
              posting_ids: jobs
                .slice(0, prefix.jobs)
                .map((job) => job.postingId),
              total: prefix.jobs,
              free: false,
              estimated_cost_cents: prefix.costCents,
              selection: input.selection,
              search_run_id: input.searchRunId,
              lease_expires_at: queuedLeaseExpiry(),
            },
          });
          return {
            run,
            skipReason: null,
            limitCents,
            ...counts,
            ...amounts,
            queued: prefix.jobs,
            stoppedBy,
            estimatedCostCents: prefix.costCents,
            requiredCents: null,
          };
        },
      );
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
      const existing = await autoScoreRunOf(this.prisma, input.searchRunId);
      if (!existing) {
        throw error;
      }
      return existingAutoDecision(existing, input.limitAtStartCents);
    }
    if (decision.run) {
      this.schedulePump(userId, 'bulk');
    }
    return decision;
  }

  /**
   * The per-card Score button (single lane). Free while the user has free
   * scores left (it takes one), else paid. Under the lock:
   * - a posting the user's running run still has to score: that run,
   *   `scoring` (nothing is created or charged). One that run already
   *   scored is not held by it: the click queues a new score;
   * - a posting queued in a single-lane run or a free run: that run,
   *   `queued` (free work is never moved to a paid run);
   * - a posting queued in a paid bulk run: moved out of it, unless that run
   *   was claimed meanwhile (then it is `scoring` there). In the same
   *   statement the run's reservation gives up the moved posting's share:
   *   the reservation minus what the rest costs now, at most the card's
   *   estimate (the rest keeps what the user agreed to for it) and never
   *   below 0. An emptied run is cancelled and holds nothing;
   * - otherwise, and after a move: appended to the newest queued
   *   single-lane run of the same kind (free, or paid) with fewer than 10
   *   postings, else a new one.
   * Checked: 409 `MATCH_QUEUE_FULL` first, then, for a paid score, 402
   * when the estimate is above the balance minus what the paid runs hold
   * after the move (a 402 rolls the move back).
   *
   * @throws 404 `JOB_NOT_FOUND` when the posting is not in the user's feed
   * @throws 422 `PROFILE_EMPTY` when the profile has no filled section, and
   *   `DESCRIPTION_TOO_SHORT` when the posting cannot be scored
   *   ({@link isScorable}), before any lock or change to the queue
   */
  async scoreCard(userId: string, postingId: string): Promise<CardScore> {
    const state = await this.prisma.userJobState.findUnique({
      where: {
        auth0_user_id_posting_id: {
          auth0_user_id: userId,
          posting_id: postingId,
        },
      },
      select: {
        posting_id: true,
        custom_description: true,
        match_scored_at: true,
        posting: true,
      },
    });
    if (!state) {
      throw jobNotFoundError();
    }
    if (
      (await this.userState.countFilledSections(userId)) <
      PROFILE_SECTIONS_REQUIRED
    ) {
      throw profileEmptyError();
    }
    if (!isScorable(state)) {
      throw descriptionTooShortError();
    }
    const [priced, profileChars] = await Promise.all([
      this.pricing.price([state]),
      this.pricing.profileChars(userId),
    ]);
    const estimate = this.billing.estimateRunCostCents(priced, {
      profileChars,
    });

    const outcome = await this.userState.withBilledOperationLock(
      userId,
      async (tx) => {
        const active = await this.userState.activeRuns(tx, userId);
        const pending = pendingPostings(active);
        const listed = pending.get(postingId);
        // A running run that already scored the posting holds nothing for
        // it (the feed shows it as scored), so the click queues a new score.
        const holder =
          listed && !scoredByRun(listed, state.match_scored_at)
            ? listed
            : undefined;
        if (
          holder &&
          (holder.status === 'running' ||
            holder.lane === 'single' ||
            holder.free)
        ) {
          return {
            card: await this.queuedRun(
              tx,
              holder.id,
              active,
              holder.status === 'running' ? 'scoring' : 'queued',
            ),
            emptied: null,
          };
        }

        const free = (await this.userState.freeScoresLeft(userId, tx)) > 0;
        const target = newestCoalescable(active, free);
        const pendingAfterMove = listed ? pending.size - 1 : pending.size;
        if (!queueHasRoom(active, pendingAfterMove, target ? 0 : 1, 1)) {
          throw matchQueueFull();
        }

        let emptied: string | null = null;
        let held: readonly ActiveMatchRun[] = active;
        if (holder) {
          // The holder's postings cannot change while the lock is held.
          const rest = holder.posting_ids.filter((id) => id !== postingId);
          let reserved = holder.estimated_cost_cents;
          if (reserved !== null && rest.length === 0) {
            reserved = new Prisma.Decimal(0);
          } else if (reserved !== null) {
            const states = await tx.userJobState.findMany({
              where: { auth0_user_id: userId, posting_id: { in: rest } },
              select: {
                posting_id: true,
                custom_description: true,
                posting: true,
              },
            });
            const byId = new Map(states.map((row) => [row.posting_id, row]));
            const restCost = this.billing.estimateRunCostCents(
              await this.pricing.price(
                rest.flatMap((id) => byId.get(id) ?? []),
                tx,
              ),
              { profileChars },
            );
            reserved = reserved.minus(
              Prisma.Decimal.min(
                estimate,
                Prisma.Decimal.max(0, reserved.minus(restCost)),
              ),
            );
          }
          const moved = await tx.$queryRaw<Array<{ remaining: number }>>`
            UPDATE "user_content"."job_match_runs"
            SET posting_ids = array_remove(posting_ids, ${postingId}),
                total = total - 1,
                estimated_cost_cents = ${reserved},
                updated_at = now() AT TIME ZONE 'UTC'
            WHERE id = ${holder.id}
              AND status = 'queued'
              AND ${postingId} = ANY(posting_ids)
            RETURNING cardinality(posting_ids) AS remaining
          `;
          if (moved.length === 0) {
            // Claimed since the read: its worker scores the posting.
            return {
              card: await this.queuedRun(tx, holder.id, active, 'scoring'),
              emptied: null,
            };
          }
          held = active.map((run) =>
            run.id === holder.id
              ? { ...run, estimated_cost_cents: reserved }
              : run,
          );
          if (Number(moved[0].remaining) === 0) {
            const cancelled = await tx.jobMatchRun.updateMany({
              where: { id: holder.id, status: 'queued' },
              data: {
                status: 'cancelled',
                error: 'CANCELLED',
                finished_at: new Date(),
              },
            });
            emptied = cancelled.count === 1 ? holder.id : null;
          }
        }
        if (free) {
          // Every take of the user is made under this lock, so the free
          // scores read above are still there.
          if (!(await this.userState.takeFreeScoresTx(tx, userId, 1))) {
            throw new Error(
              `Free scores of user ${userId} changed under the lock`,
            );
          }
        } else {
          await this.assertAvailable(tx, userId, held, estimate);
        }

        if (target) {
          const appended = await tx.jobMatchRun.updateMany({
            where: {
              id: target.id,
              status: 'queued',
              total: { lt: SINGLE_LANE_COALESCE_MAX },
            },
            data: {
              posting_ids: { push: postingId },
              total: { increment: 1 },
              ...(free
                ? {}
                : { estimated_cost_cents: { increment: estimate } }),
            },
          });
          if (appended.count === 1) {
            return {
              card: await this.queuedRun(tx, target.id, active, 'queued'),
              emptied,
            };
          }
          // Claimed since the read: a new run after all, if there is room.
          if (!queueHasRoom(active, pendingAfterMove, 1, 1)) {
            throw matchQueueFull();
          }
        }

        const run = await tx.jobMatchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'queued',
            origin: 'card',
            lane: 'single',
            posting_ids: [postingId],
            total: 1,
            free,
            estimated_cost_cents: free ? null : estimate,
            selection: { kind: 'card' },
            lease_expires_at: queuedLeaseExpiry(),
          },
        });
        return {
          card: {
            run,
            scoring: 'queued' as const,
            queuePosition: queuedInLane(active, 'single') + 1,
          },
          emptied,
        };
      },
    );

    if (outcome.emptied) {
      await this.settlement.settleEnded({ id: outcome.emptied, free: false });
    }
    if (outcome.card.scoring === 'queued') {
      this.schedulePump(userId, outcome.card.run.lane as MatchRunLane);
    }
    return outcome.card;
  }

  /**
   * `DELETE match-runs/:runId`: cancels a queued run (`CANCELLED`). The
   * compare-and-set winner settles it (a free run gives its free scores
   * back).
   *
   * @throws 404 `RUN_NOT_FOUND` for an unknown run or another user's
   * @throws 409 `RUN_NOT_CANCELLABLE` (`details.status`) once it runs or
   *   ended
   */
  async cancel(userId: string, runId: string): Promise<JobMatchRun> {
    const run = await this.prisma.jobMatchRun.findFirst({
      where: { id: runId, auth0_user_id: userId },
    });
    if (!run) {
      throw runNotFound();
    }
    if (!(await this.cancelQueued(run, 'CANCELLED'))) {
      const current = await this.prisma.jobMatchRun.findUnique({
        where: { id: runId },
        select: { status: true },
      });
      throw jobsHttpError(
        'RUN_NOT_CANCELLABLE',
        HttpStatus.CONFLICT,
        'This scoring run has already started or ended.',
        { status: current?.status ?? run.status },
      );
    }
    return this.prisma.jobMatchRun.findUniqueOrThrow({ where: { id: runId } });
  }

  /**
   * Compare-and-set of a queued run to `cancelled` with `error`; the winner
   * settles it ({@link MatchRunSettlementService.settleEnded}: a free run
   * gives its free scores back, a paid one is recorded as charged 0).
   *
   * @returns whether this call cancelled it
   */
  async cancelQueued(
    run: Pick<JobMatchRun, 'id' | 'free'>,
    error: MatchRunErrorCode,
  ): Promise<boolean> {
    const won = await this.prisma.jobMatchRun.updateMany({
      where: { id: run.id, status: 'queued' },
      data: { status: 'cancelled', error, finished_at: new Date() },
    });
    if (won.count === 0) {
      return false;
    }
    await this.settlement.settleEnded(run);
    return true;
  }

  /**
   * Runs the queued runs of one lane of the user, oldest first, until none
   * is left: claims the head by compare-and-set (`queued` to `running` with
   * a lease) and executes it. Returns when the lane is empty, when another
   * process holds its running run (the per-lane unique index rejects the
   * claim; that process pumps when its run ends), or on a database error
   * (logged). A head queued longer than 2 hours is cancelled (`EXPIRED`).
   * Once the app shuts down ({@link JobRunScheduler.isStopping}) it claims
   * no further run: the lane's runs stay queued for another instance. The
   * flag is read at the top of each turn and again just before the claim,
   * so a pump awaiting its read of the head when shutdown starts claims
   * nothing either (cancelling an expired head sends it back to the top).
   */
  async pump(userId: string, lane: MatchRunLane): Promise<void> {
    for (;;) {
      if (this.scheduler.isStopping) {
        return;
      }
      const head = await this.prisma.jobMatchRun.findFirst({
        where: { auth0_user_id: userId, lane, status: 'queued' },
        orderBy: { queue_seq: 'asc' },
        select: { id: true, free: true, created_at: true },
      });
      if (!head) {
        return;
      }
      const now = new Date();
      if (head.created_at.getTime() < now.getTime() - QUEUE_MAX_WAIT_MS) {
        if (await this.cancelQueued(head, 'EXPIRED')) {
          this.logger.warn(
            `Match run ${head.id} of user ${userId} waited over 2 hours and was cancelled`,
          );
        }
        continue;
      }
      if (this.scheduler.isStopping) {
        return;
      }

      let claimed: number;
      try {
        claimed = (
          await this.prisma.jobMatchRun.updateMany({
            where: { id: head.id, status: 'queued' },
            data: {
              status: 'running',
              started_at: now,
              lease_expires_at: leaseExpiry(now),
            },
          })
        ).count;
      } catch (error) {
        if (isUniqueViolation(error)) {
          return;
        }
        throw error;
      }
      if (claimed === 0) {
        // Cancelled, emptied or claimed by another pump since the read.
        continue;
      }
      const run = await this.prisma.jobMatchRun.findUniqueOrThrow({
        where: { id: head.id },
      });
      await this.worker.execute(run);
    }
  }

  /** {@link pump} on a later turn of the event loop. */
  schedulePump(userId: string, lane: MatchRunLane): void {
    this.scheduler.schedule(`Match queue (${lane} lane of ${userId})`, () =>
      this.pump(userId, lane),
    );
  }

  /**
   * Recovers the user's running runs whose worker died
   * (`MatchRunSettlementService.recoverExpired`), then schedules a pump for
   * every lane that has a queued run and no running run.
   */
  async recover(userId: string): Promise<void> {
    await this.settlement.recoverExpired(userId);
    const active = await this.prisma.jobMatchRun.findMany({
      where: {
        auth0_user_id: userId,
        status: { in: [...ACTIVE_RUN_STATUSES] },
      },
      select: { lane: true, status: true },
    });
    for (const lane of new Set(active.map((run) => run.lane))) {
      const inLane = active.filter((run) => run.lane === lane);
      if (inLane.every((run) => run.status === 'queued')) {
        this.schedulePump(userId, lane as MatchRunLane);
      }
    }
  }

  /**
   * 402 when `estimate` is above the balance minus what the user's paid
   * runs hold ({@link JobsUserStateService.heldCents}). The balance is read
   * through the lock's transaction.
   */
  private async assertAvailable(
    tx: Prisma.TransactionClient,
    userId: string,
    active: readonly ActiveMatchRun[],
    estimate: number,
  ): Promise<void> {
    const available = await this.availableCents(tx, userId, active);
    if (estimate > available) {
      this.logger.warn(
        `Insufficient funds for user ${userId}: required ${estimate} cents, available ${available} cents after reservations`,
      );
      throw new InsufficientFundsException(estimate, Math.max(0, available));
    }
  }

  /**
   * The balance minus what the user's active paid runs hold, never below 0:
   * a run that costs nothing is never refused for another run's
   * reservation.
   */
  private async availableCents(
    tx: Prisma.TransactionClient,
    userId: string,
    active: readonly ActiveMatchRun[],
  ): Promise<number> {
    const balance = await this.billing.getBalanceCents(userId, tx);
    return Math.max(
      0,
      new Prisma.Decimal(balance)
        .minus(await this.userState.heldCents(tx, userId, active))
        .toDecimalPlaces(4)
        .toNumber(),
    );
  }

  /** A run of `active` read in full, with its queue position. */
  private async queuedRun(
    tx: Prisma.TransactionClient,
    runId: string,
    active: readonly ActiveMatchRun[],
    scoring: CardScore['scoring'],
  ): Promise<CardScore> {
    const run = await tx.jobMatchRun.findUniqueOrThrow({
      where: { id: runId },
    });
    return {
      run,
      scoring,
      queuePosition:
        run.status === 'queued' ? queuePosition(active, run) : null,
    };
  }
}

/** Queued runs of `lane` in `active`. */
/**
 * The auto-score run of a search run, whatever its status, or null; the
 * automatic free match an older search run queued is not it
 * ({@link isAutoScoreRun}).
 */
async function autoScoreRunOf(
  client: Prisma.TransactionClient,
  searchRunId: string,
): Promise<JobMatchRun | null> {
  const runs = await client.jobMatchRun.findMany({
    where: { search_run_id: searchRunId, origin: 'auto' },
  });
  return runs.find(isAutoScoreRun) ?? null;
}

/** An existing auto-score run as the decision, counted as all there is. */
function existingAutoDecision(
  run: JobMatchRun,
  limitCents: number,
): AutoEnqueueDecision {
  return {
    run,
    skipReason: null,
    limitCents,
    candidates: run.total,
    inOtherRuns: 0,
    unscorable: 0,
    queued: run.total,
    stoppedBy: null,
    estimatedCostCents: run.estimated_cost_cents?.toNumber() ?? 0,
    requiredCents: null,
    balanceCents: null,
    availableCents: null,
  };
}

function queuedInLane(
  active: readonly ActiveMatchRun[],
  lane: MatchRunLane,
): number {
  return active.filter((run) => run.lane === lane && run.status === 'queued')
    .length;
}

/** 1-based position of a queued run among the queued runs of its lane. */
export function queuePosition(
  active: ReadonlyArray<Pick<ActiveMatchRun, 'lane' | 'status' | 'queue_seq'>>,
  run: Pick<ActiveMatchRun, 'lane' | 'queue_seq'>,
): number {
  return active.filter(
    (other) =>
      other.lane === run.lane &&
      other.status === 'queued' &&
      other.queue_seq <= run.queue_seq,
  ).length;
}

/**
 * The newest queued single-lane run of the kind asked for (`free`, or paid
 * with a reservation) with room for one more posting.
 */
function newestCoalescable(
  active: readonly ActiveMatchRun[],
  free: boolean,
): ActiveMatchRun | null {
  const candidates = active.filter(
    (run) =>
      run.lane === 'single' &&
      run.status === 'queued' &&
      run.free === free &&
      (free || run.estimated_cost_cents !== null) &&
      run.total < SINGLE_LANE_COALESCE_MAX,
  );
  return candidates.length > 0 ? candidates[candidates.length - 1] : null;
}

/** The run holding every one of `postingIds`, when a single run does. */
function soleHolder(
  postingIds: readonly string[],
  pending: ReadonlyMap<string, ActiveMatchRun>,
): string | null {
  const holders = new Set(
    postingIds.map((postingId) => pending.get(postingId)?.id ?? null),
  );
  const [only] = holders;
  return holders.size === 1 && only ? only : null;
}

/**
 * 409 `NOTHING_TO_SCORE`. It says the descriptions are too short only when
 * that is the whole reason: some postings were left out as not scorable and
 * none is pending. Any other case (an empty selection included) keeps the
 * "already scored or waiting" text.
 */
function nothingToScore(
  alreadyQueued: number,
  runId: string | null,
  unscorable = 0,
): HttpException {
  return jobsHttpError(
    'NOTHING_TO_SCORE',
    HttpStatus.CONFLICT,
    unscorable > 0 && alreadyQueued === 0
      ? 'None of these jobs can be scored: their descriptions are too short.'
      : 'All of these jobs are already scored or waiting to be scored.',
    {
      alreadyQueued,
      ...(runId ? { runId } : {}),
      ...(unscorable > 0 ? { unscorable } : {}),
    },
    { variant: unscorable > 0 && alreadyQueued === 0 ? 'tooShort' : 'queued' },
  );
}

/** 409 `ESTIMATE_CHANGED`. */
function estimateChanged(estimatedCostCents: number): HttpException {
  return jobsHttpError(
    'ESTIMATE_CHANGED',
    HttpStatus.CONFLICT,
    'The cost changed. Check the new estimate.',
    { estimatedCostCents },
  );
}
