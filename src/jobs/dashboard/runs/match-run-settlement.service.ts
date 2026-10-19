import { Injectable } from '@nestjs/common';
import { type JobMatchRun, Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { isUniqueViolation } from '../../shared/postings/job-postings.service';
import { MATCH_CHARGE_DESCRIPTION } from '../core/jobs-dashboard.constants';
import { JobsBillingService } from '../jobs-billing.service';
import { JobsUserStateService } from '../jobs-user-state.service';
import { TERMINAL_MATCH_RUN_STATUSES } from './dto/runs.dto';
import { readUsages } from './match-run-usage';
import { runningLeaseLapsed } from './run-lease';

/** Longest `charge_error` stored on a run (the full error is logged). */
const CHARGE_ERROR_MAX_CHARS = 500;

/**
 * Idempotency key of a paid match run's DEDUCTION transaction. The key is
 * unique on `transactions`, so a run can be charged at most once whoever
 * charges it and however often.
 */
export function matchRunChargeKey(runId: string): string {
  return `jobs-match-run:${runId}`;
}

/** A usage entry as stored in a run's `usage` JSON. */
export function toUsageJson(usage: TokenUsage): Prisma.InputJsonObject {
  return {
    model: usage.model,
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
  };
}

/**
 * Settles match runs (D6, critic fix V1): charges a paid run's recorded
 * usage exactly once, gives a free run's unused free scores back once, and
 * recovers running runs whose worker died. Shared by the match worker,
 * the queue and every read or start of the user's match runs.
 */
@Injectable()
export class MatchRunSettlementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: JobsBillingService,
    private readonly userState: JobsUserStateService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Charges a paid run's stored `usage` once, then records the charge.
   * The deduction is never above the run's `estimated_cost_cents`, the
   * cost the user agreed to (the reservation set when the run started): a
   * higher actual cost is deducted at it, and logged. A paid run with no
   * estimate is charged its actual cost, with a warning.
   *
   * Exactly-once comes from the transaction's unique idempotency key
   * ({@link matchRunChargeKey}), not from `charged_at`: the deduction is
   * made first, and `charged_at`, `cost_cents` and the token counts are set
   * afterwards with `WHERE charged_at IS NULL`. The recorded cost is always
   * the amount of the transaction under the key. So
   * - a transaction already under the key (a crash between the deduction
   *   and `charged_at`, or a caller that lost a race) is recorded as is,
   *   without trying another deduction;
   * - concurrent callers that all try the deduction: one succeeds, the
   *   others hit `P2002`, or find no balance left when the winner's charge
   *   emptied it (`chargeUsage` then deducts 0); either way they read the
   *   amount back from the winner's transaction;
   * - any other billing error leaves `charged_at` NULL and stores
   *   `charge_error`, so the next sweep tries again.
   *
   * Free runs, already charged runs and unknown ids are left alone. A run
   * with no usage is recorded as charged with cost 0. Never throws: errors
   * are logged.
   */
  async chargeOnce(runId: string): Promise<void> {
    try {
      await this.charge(runId);
    } catch (error) {
      this.logger.error(
        `Could not settle the charge of match run ${runId}: ${errorMessage(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Settles a run this caller just moved to a terminal status with a
   * compare-and-set that updated 1 row: a free run gives back the free
   * scores of the jobs it did not score ({@link settleFree}); a paid run is
   * charged its recorded usage once ({@link chargeOnce}; a run that never
   * ran is recorded as charged with cost 0). Never throws.
   */
  async settleEnded(run: Pick<JobMatchRun, 'id' | 'free'>): Promise<void> {
    if (run.free) {
      await this.settleFree(run.id);
    } else {
      await this.chargeOnce(run.id);
    }
  }

  /**
   * Settles a terminal free run once, in one transaction: a compare-and-set
   * records it as settled (`charged_at` set, `cost_cents` 0: a free run is
   * never charged), and the free scores of the jobs it did not score
   * (`total - scored`: skipped, failed, or never reached) go back to the
   * user. A job scored keeps its free score, cached or not. The
   * compare-and-set makes it idempotent: a second settle of the run (a
   * recovery racing the worker) gives nothing back again. Never throws.
   *
   * @returns the free scores given back (0 when the run was settled already)
   */
  async settleFree(runId: string): Promise<number> {
    try {
      const settled = await this.prisma.$transaction(async (tx) => {
        const won = await tx.jobMatchRun.updateMany({
          where: {
            id: runId,
            free: true,
            charged_at: null,
            status: { in: [...TERMINAL_MATCH_RUN_STATUSES] },
          },
          data: { charged_at: new Date(), cost_cents: 0 },
        });
        if (won.count === 0) {
          return null;
        }
        const run = await tx.jobMatchRun.findUniqueOrThrow({
          where: { id: runId },
          select: { auth0_user_id: true, total: true, scored: true },
        });
        const back = Math.max(0, run.total - run.scored);
        await this.userState.giveBackFreeScores(tx, run.auth0_user_id, back);
        return { ...run, back };
      });
      if (settled && settled.back > 0) {
        this.logger.log(
          `Gave ${settled.back} free score(s) back to user ${settled.auth0_user_id} (match run ${runId} scored ${settled.scored} of ${settled.total})`,
        );
      }
      return settled?.back ?? 0;
    } catch (error) {
      this.logger.error(
        `Could not settle free match run ${runId} (its free scores were not given back): ${errorMessage(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return 0;
    }
  }

  /**
   * Recovery, run on every read and start of the user's match runs and by
   * the queue sweeper:
   * 1. Each `running` run whose lease is missing or expired becomes
   *    `failed` with `INTERRUPTED` through a per-run compare-and-set; the
   *    caller that won it settles it ({@link settleEnded}). Queued runs
   *    have no lease and are never interrupted for waiting.
   * 2. Every terminal run not yet settled (`charged_at` NULL: a crash
   *    between its terminal compare-and-set and its settlement, or a
   *    settlement that failed) is settled ({@link settleEnded}): a paid run
   *    is charged, a free run gives back its unused free scores. Both are
   *    idempotent, so a run another caller settles meanwhile is left as it
   *    is. The free runs that ended before free runs were settled were
   *    marked settled by the `jobs_free_scores` migration.
   *
   * The queue pumps the lanes this leaves idle (`MatchQueueService.recover`).
   */
  async recoverExpired(userId: string, now: Date = new Date()): Promise<void> {
    const lapsed = await this.prisma.jobMatchRun.findMany({
      where: { auth0_user_id: userId, ...runningLeaseLapsed(now) },
      select: { id: true, free: true },
    });
    for (const { id, free } of lapsed) {
      const won = await this.prisma.jobMatchRun.updateMany({
        where: { id, ...runningLeaseLapsed(now) },
        data: {
          status: 'failed',
          error: 'INTERRUPTED',
          finished_at: now,
          lease_expires_at: null,
        },
      });
      if (won.count === 1) {
        this.logger.warn(`Match run ${id} of user ${userId} was interrupted`);
        await this.settleEnded({ id, free });
      }
    }

    const unsettled = await this.prisma.jobMatchRun.findMany({
      where: {
        auth0_user_id: userId,
        charged_at: null,
        status: { in: [...TERMINAL_MATCH_RUN_STATUSES] },
      },
      select: { id: true, free: true },
    });
    for (const run of unsettled) {
      await this.settleEnded(run);
    }
  }

  private async charge(runId: string): Promise<void> {
    const run = await this.prisma.jobMatchRun.findUnique({
      where: { id: runId },
    });
    if (!run || run.free || run.charged_at) {
      return;
    }

    const usages = readUsages(run.usage);
    const promptTokens = sum(usages, 'promptTokens');
    const completionTokens = sum(usages, 'completionTokens');
    const key = matchRunChargeKey(run.id);
    let costCents = 0;

    if (usages.length > 0) {
      const existing = await this.chargedCents(key);
      if (existing !== null) {
        costCents = existing;
      } else {
        const capCents = run.estimated_cost_cents?.toNumber() ?? null;
        if (capCents === null) {
          this.logger.warn(
            `Paid match run ${run.id} has no estimate; charging its usage uncapped`,
          );
        }
        try {
          const summary = await this.billing.chargeUsage(
            run.auth0_user_id,
            usages,
            MATCH_CHARGE_DESCRIPTION,
            {
              matchRunId: run.id,
              origin: run.origin,
              searchRunId: run.search_run_id,
              jobsMatched: run.scored,
              cachedJobs: run.cached_jobs,
              extractedJobs: Math.max(0, run.scored - run.cached_jobs),
            },
            {
              idempotencyKey: key,
              ...(capCents === null ? {} : { maxCostCents: capCents }),
            },
          );
          // 0 for real usage: nothing was deducted because the balance was
          // empty, possibly emptied by a concurrent charge of this run.
          costCents =
            summary.costCents > 0
              ? summary.costCents
              : ((await this.chargedCents(key)) ?? 0);
        } catch (error) {
          const charged = isUniqueViolation(error)
            ? await this.chargedCents(key)
            : null;
          if (charged === null) {
            await this.recordChargeError(run.id, error);
            return;
          }
          costCents = charged;
        }
      }
    }

    await this.prisma.jobMatchRun.updateMany({
      where: { id: run.id, charged_at: null },
      data: {
        charged_at: new Date(),
        cost_cents: costCents,
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        charge_error: null,
      },
    });
  }

  /** Cents deducted by the transaction under `key`, or null when none exists. */
  private async chargedCents(key: string): Promise<number | null> {
    const charged = await this.prisma.transaction.findUnique({
      where: { idempotency_key: key },
      select: { amount_cents: true },
    });
    return charged
      ? new Decimal(charged.amount_cents).negated().toNumber()
      : null;
  }

  private async recordChargeError(
    runId: string,
    error: unknown,
  ): Promise<void> {
    const message = errorMessage(error);
    this.logger.error(
      `Charging match run ${runId} failed; the next recovery retries it: ${message}`,
      error instanceof Error ? error.stack : undefined,
    );
    await this.prisma.jobMatchRun.updateMany({
      where: { id: runId, charged_at: null },
      data: { charge_error: message.slice(0, CHARGE_ERROR_MAX_CHARS) },
    });
  }
}

function sum(
  usages: TokenUsage[],
  key: 'promptTokens' | 'completionTokens',
): number {
  return usages.reduce((total, usage) => total + usage[key], 0);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
