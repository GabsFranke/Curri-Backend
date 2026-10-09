import { Injectable } from '@nestjs/common';
import type { JobMatchRun, JobPosting, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { MatchingService } from '../../shared/matching/matching.service';
import type {
  JobEvaluatedEvent,
  MatchJobsResult,
} from '../../shared/matching/matching.types';
import { JobPostingsService } from '../../shared/postings/job-postings.service';
import { postingKey } from '../../shared/postings/posting.mapper';
import {
  contentHashForUser,
  listingForUser,
} from '../core/custom-description.util';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import type { RunErrorCode, SkippedPostingDto } from './dto/runs.dto';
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
  /** The run's postings by `postingKey(source, external_id)`. */
  postings: Map<string, JobPosting>;
  /** Requested postings that no longer exist. */
  missing: string[];
  /**
   * Content hash each score is recorded under, by posting id: of the
   * description the user pasted, when there is one.
   */
  contentHashes: Map<string, string>;
  fingerprint: string;
  /** Aborted once the run's lease is lost. */
  controller: AbortController;
}

/**
 * Executes one match run (D5, D6) in the background.
 *
 * 1. Claims the `queued` run (compare-and-set to `running` with a lease)
 *    and renews the lease every 15 s; a lost lease aborts the work.
 * 2. Scores the postings with `MatchingService.matchJobs`. As each job is
 *    evaluated its score (with the provisional insight), the `scored`
 *    increment, its usage and an `EXTRACTION_FAILED` skip are written in
 *    one lease-guarded transaction, so progress is visible while it runs.
 * 3. Then, in one guarded transaction, every final score (with the model's
 *    insight) and the run's totals, including `usage = result.usage` with
 *    the batched insight call (critic fix V2).
 * 4. Paid: charges once (`MatchRunSettlementService.chargeOnce`). Then the
 *    compare-and-set to `completed`; its winner applies the free-claim rule.
 *
 * A worker whose lease was lost (the run was recovered elsewhere, or
 * deleted) writes nothing more and stops before its next job. An
 * unexpected error marks the run `failed` with `INTERNAL`, and a paid run
 * is still charged for the usage it recorded.
 */
@Injectable()
export class MatchRunWorker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly matching: MatchingService,
    private readonly postings: JobPostingsService,
    private readonly fingerprints: ProfileFingerprintService,
    private readonly writer: RunResultsWriter,
    private readonly settlement: MatchRunSettlementService,
    private readonly logger: LoggerService,
  ) {}

  /** Runs the match run `runId` if it is still `queued`. */
  async run(runId: string): Promise<void> {
    const startedAt = new Date();
    const claimed = await this.prisma.jobMatchRun.updateMany({
      where: { id: runId, status: 'queued' },
      data: {
        status: 'running',
        started_at: startedAt,
        lease_expires_at: leaseExpiry(startedAt),
      },
    });
    if (claimed.count === 0) {
      return;
    }
    const run = await this.prisma.jobMatchRun.findUnique({
      where: { id: runId },
    });
    if (!run) {
      return;
    }

    const controller = new AbortController();
    const heartbeat = startHeartbeat(() => this.renewLease(runId), {
      onLost: () => controller.abort(new RunLeaseLostError(runId)),
      onError: (error) =>
        this.logger.warn(
          `Lease renewal of match run ${runId} failed: ${errorMessage(error)}`,
        ),
    });

    try {
      await this.execute(run, controller);
    } catch (error) {
      if (controller.signal.aborted) {
        this.logger.warn(
          `Match run ${runId} stopped: its lease was lost (${errorMessage(error)})`,
        );
        return;
      }
      this.logger.error(
        `Match run ${runId} failed: ${errorMessage(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      await this.finish(run, 'failed', 'INTERNAL');
    } finally {
      heartbeat.stop();
    }
  }

  private async execute(
    run: JobMatchRun,
    controller: AbortController,
  ): Promise<void> {
    const rows = await this.postings.findByIds(run.posting_ids);
    const found = new Set(rows.map((row) => row.id));
    const custom = await this.customDescriptions(
      run.auth0_user_id,
      rows.map((row) => row.id),
    );
    const context: MatchRunContext = {
      run,
      postings: new Map(
        rows.map((row) => [postingKey(row.source, row.external_id), row]),
      ),
      missing: run.posting_ids.filter((id) => !found.has(id)),
      contentHashes: new Map(
        rows.map((row) => [
          row.id,
          contentHashForUser(row, custom.get(row.id)),
        ]),
      ),
      fingerprint: await this.fingerprints.compute(run.auth0_user_id),
      controller,
    };

    // Events are written one at a time, in completion order. A failed event
    // write is logged; the final write below reconciles the totals.
    let writes = Promise.resolve();
    const result = await this.matching.matchJobs(
      run.auth0_user_id,
      rows.map((row) => listingForUser(row, custom.get(row.id))),
      {
        signal: controller.signal,
        onJobEvaluated: (event) => {
          writes = writes
            .then(() => this.recordEvaluation(context, event))
            .catch((error: unknown) =>
              this.logger.error(
                `Match run ${run.id}: could not record job ${event.job.id}: ${errorMessage(error)}`,
                error instanceof Error ? error.stack : undefined,
              ),
            );
          return writes;
        },
      },
    );
    await writes;

    if (!(await this.writeFinal(context, result))) {
      controller.abort(new RunLeaseLostError(run.id));
      this.logger.warn(
        `Match run ${run.id} stopped before its final write: its lease was lost`,
      );
      return;
    }
    if (!run.free) {
      await this.settlement.chargeOnce(run.id);
    }
    await this.finish(run, 'completed', null);
  }

  /**
   * Writes one evaluated job: the `scored` increment and its score, or an
   * `EXTRACTION_FAILED` skip, plus its usage, all after the lease guard in
   * one transaction. A lost lease aborts the run instead.
   */
  private async recordEvaluation(
    context: MatchRunContext,
    event: JobEvaluatedEvent,
  ): Promise<void> {
    const { run } = context;
    const posting = context.postings.get(
      postingKey(event.job.source, event.job.id),
    );
    if (!posting) {
      return;
    }

    const now = new Date();
    const owned = await this.prisma.$transaction(async (tx) => {
      const guard = await tx.jobMatchRun.updateMany({
        where: { id: run.id, ...leaseHeld(now) },
        data: {
          lease_expires_at: leaseExpiry(now),
          ...(event.score ? { scored: { increment: 1 } } : {}),
        },
      });
      if (guard.count === 0) {
        return false;
      }

      if (event.usage || !event.score) {
        const current = await tx.jobMatchRun.findUniqueOrThrow({
          where: { id: run.id },
          select: { usage: true, skipped: true },
        });
        const data: Prisma.JobMatchRunUpdateInput = {};
        if (event.usage) {
          data.usage = [...jsonArray(current.usage), toUsageJson(event.usage)];
        }
        if (!event.score) {
          data.skipped = [
            ...jsonArray(current.skipped),
            skippedJson({ postingId: posting.id, reason: 'EXTRACTION_FAILED' }),
          ];
        }
        await tx.jobMatchRun.update({ where: { id: run.id }, data });
      }

      if (event.score) {
        await this.writer.writeScore(
          tx,
          run.auth0_user_id,
          posting.id,
          event.score,
          {
            fingerprint: context.fingerprint,
            contentHash:
              context.contentHashes.get(posting.id) ?? posting.content_hash,
            scoredAt: now,
          },
        );
      }
      return true;
    });

    if (!owned) {
      context.controller.abort(new RunLeaseLostError(run.id));
    }
  }

  /**
   * The descriptions the user pasted for these postings, by posting id
   * (only those with one): they replace the posting description when
   * scoring, so the score reads the full text.
   */
  private async customDescriptions(
    userId: string,
    postingIds: string[],
  ): Promise<Map<string, string>> {
    if (postingIds.length === 0) {
      return new Map();
    }
    const states = await this.prisma.userJobState.findMany({
      where: {
        auth0_user_id: userId,
        posting_id: { in: postingIds },
        custom_description: { not: null },
      },
      select: { posting_id: true, custom_description: true },
    });
    return new Map(
      states.flatMap((state) =>
        state.custom_description
          ? [[state.posting_id, state.custom_description] as const]
          : [],
      ),
    );
  }

  /**
   * After `matchJobs` returned: every final score (the model's insight
   * replaces the provisional one) and the run totals. `scored`, `skipped`
   * and `usage` are recomputed from the result, which reconciles any event
   * write that failed; they only grow.
   *
   * @returns false when the lease was lost (nothing written)
   */
  private async writeFinal(
    context: MatchRunContext,
    result: MatchJobsResult,
  ): Promise<boolean> {
    const { run } = context;
    const now = new Date();
    const failedIds = result.failed.flatMap((job) => {
      const posting = context.postings.get(postingKey(job.source, job.id));
      return posting ? [posting.id] : [];
    });
    const skipped = [
      ...jsonArray(run.skipped),
      ...context.missing.map((postingId) =>
        skippedJson({ postingId, reason: 'NOT_FOUND' }),
      ),
      ...failedIds.map((postingId) =>
        skippedJson({ postingId, reason: 'EXTRACTION_FAILED' }),
      ),
    ];

    return this.prisma.$transaction(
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
          if (posting) {
            await this.writer.writeScore(
              tx,
              run.auth0_user_id,
              posting.id,
              match,
              {
                fingerprint: context.fingerprint,
                contentHash:
                  context.contentHashes.get(posting.id) ?? posting.content_hash,
                scoredAt: now,
              },
            );
          }
        }

        // Token totals are reported for free runs too; a paid run's charge
        // rewrites them with the same sums.
        await tx.jobMatchRun.update({
          where: { id: run.id },
          data: {
            scored: result.matches.length,
            skipped,
            usage: result.usage.map(toUsageJson),
            cached_jobs: result.cachedJobs,
            prompt_tokens: sumTokens(result, 'promptTokens'),
            completion_tokens: sumTokens(result, 'completionTokens'),
          },
        });
        return true;
      },
      { timeout: RUN_WRITE_TX_TIMEOUT_MS },
    );
  }

  /**
   * Compare-and-set from `running` to a terminal status. Only the caller
   * that won it settles: the free-claim rule for a free run, and for a paid
   * run that failed, the charge for the usage it recorded.
   */
  private async finish(
    run: JobMatchRun,
    status: 'completed' | 'failed',
    error: RunErrorCode | null,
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
    if (won.count === 0) {
      return;
    }
    if (run.free) {
      await this.settlement.releaseFreeClaimIfUnused(run.id);
    } else if (status === 'failed') {
      await this.settlement.chargeOnce(run.id);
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
  result: MatchJobsResult,
  key: 'promptTokens' | 'completionTokens',
): number {
  return result.usage.reduce((total, usage) => total + usage[key], 0);
}

function skippedJson(skipped: SkippedPostingDto): Prisma.InputJsonObject {
  return { postingId: skipped.postingId, reason: skipped.reason };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
