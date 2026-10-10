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
import { leaseLapsed } from './run-lease';

/** Terminal statuses of a match run. */
const TERMINAL_MATCH_RUN_STATUSES = ['completed', 'failed'];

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

/** The well-formed entries of a run's stored `usage` JSON. */
export function readUsages(value: Prisma.JsonValue): TokenUsage[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const usages: TokenUsage[] = [];
  for (const item of value) {
    if (
      typeof item === 'object' &&
      item !== null &&
      !Array.isArray(item) &&
      typeof item.model === 'string' &&
      typeof item.promptTokens === 'number' &&
      typeof item.completionTokens === 'number'
    ) {
      usages.push({
        model: item.model,
        promptTokens: item.promptTokens,
        completionTokens: item.completionTokens,
      });
    }
  }
  return usages;
}

/**
 * Whether a match run keeps the one-time free match (critic fix V5): it is
 * free and scored a posting or recorded usage. A free run that used nothing
 * gives the claim back when it ends (see
 * {@link MatchRunSettlementService.releaseFreeClaimIfUnused}); a paid run
 * never holds it. Final once the run is terminal.
 */
export function keepsFreeMatchClaim(
  run: Pick<JobMatchRun, 'free' | 'scored' | 'usage'>,
): boolean {
  return run.free && (run.scored > 0 || readUsages(run.usage).length > 0);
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
 * Settles match runs (D6, critic fixes V1, V5, V6): charges a paid run's
 * recorded usage exactly once, gives an unused free match back, and
 * recovers runs whose worker died. Shared by the match worker and every
 * read or start of the user's match runs.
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
   * Gives the free match back when the run used nothing (critic fix V5):
   * the run is free, scored no posting and recorded no usage. A free run
   * that scored only cached postings keeps the claim, or cache hits would
   * buy unlimited free matches.
   *
   * Call it only after this caller's compare-and-set moved the run to a
   * terminal status (1 row updated), so exactly one caller decides, on
   * final values.
   *
   * @returns whether the claim was released
   */
  async releaseFreeClaimIfUnused(runId: string): Promise<boolean> {
    const run = await this.prisma.jobMatchRun.findUnique({
      where: { id: runId },
      select: { auth0_user_id: true, free: true, scored: true, usage: true },
    });
    if (!run?.free || keepsFreeMatchClaim(run)) {
      return false;
    }
    try {
      await this.userState.releaseFreeMatch(run.auth0_user_id);
      this.logger.log(
        `Released the free match of user ${run.auth0_user_id} (match run ${runId} used nothing)`,
      );
      return true;
    } catch (error) {
      this.logger.error(
        `Could not release the free match of user ${run.auth0_user_id}: ${errorMessage(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }

  /**
   * Recovery, run on every read and start of the user's match runs:
   * 1. Each `queued`/`running` run whose lease is missing or expired becomes
   *    `failed` with `INTERRUPTED` through a per-run compare-and-set; the
   *    caller that won it applies the free-claim rule.
   * 2. Every terminal paid run not yet charged (a crash before the charge,
   *    or a failed charge) is charged through {@link chargeOnce}.
   */
  async recoverExpired(userId: string, now: Date = new Date()): Promise<void> {
    const lapsed = await this.prisma.jobMatchRun.findMany({
      where: { auth0_user_id: userId, ...leaseLapsed(now) },
      select: { id: true },
    });
    for (const { id } of lapsed) {
      const won = await this.prisma.jobMatchRun.updateMany({
        where: { id, ...leaseLapsed(now) },
        data: {
          status: 'failed',
          error: 'INTERRUPTED',
          finished_at: now,
          lease_expires_at: null,
        },
      });
      if (won.count === 1) {
        this.logger.warn(`Match run ${id} of user ${userId} was interrupted`);
        await this.releaseFreeClaimIfUnused(id);
      }
    }

    const unpaid = await this.prisma.jobMatchRun.findMany({
      where: {
        auth0_user_id: userId,
        free: false,
        charged_at: null,
        status: { in: TERMINAL_MATCH_RUN_STATUSES },
      },
      select: { id: true },
    });
    for (const { id } of unpaid) {
      await this.chargeOnce(id);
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
        try {
          const summary = await this.billing.chargeUsage(
            run.auth0_user_id,
            usages,
            MATCH_CHARGE_DESCRIPTION,
            {
              matchRunId: run.id,
              jobsMatched: run.scored,
              cachedJobs: run.cached_jobs,
              extractedJobs: Math.max(0, run.scored - run.cached_jobs),
            },
            { idempotencyKey: key },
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
