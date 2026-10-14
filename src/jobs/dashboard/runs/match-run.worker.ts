import { Injectable } from '@nestjs/common';
import type { JobMatchRun, JobPosting, Prisma } from '@prisma/client';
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
import { READING_WAIT_MS } from '../../shared/matching/score-v3.util';
import { JobPostingsService } from '../../shared/postings/job-postings.service';
import { postingKey } from '../../shared/postings/posting.mapper';
import type { JobListing } from '../../types/job.types';
import {
  contentHashForUser,
  listingForUser,
  isScorable,
} from '../core/custom-description.util';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import { outdatedByScorer } from '../feed/feed-query.builder';
import { JobsBillingService } from '../jobs-billing.service';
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
  fingerprint: string;
  /**
   * Until when (epoch ms) the run's chunks may wait for a fresh profile
   * reading, {@link READING_WAIT_MS} after the run started: once per run,
   * not once per chunk. Undefined when the start check allowed no reading
   * call: the stored reading (or the fallback) is used, and the scores stay
   * outdated for the profile until a later run reads it.
   */
  readingDeadline: number | undefined;
  /**
   * The run only waits for a reading another lane or instance is making:
   * it never asks for one, so it makes and bills no call.
   */
  readingPollOnly: boolean;
  /**
   * A refresh run (origin `refresh`): requirements cached at any age, and
   * its scores written only over the score each job had at the start check
   * (`unchangedSince`).
   */
  refresh: boolean;
  /** Listing ids of the jobs refreshed for free: their calls are not billed. */
  unbilledJobIds: Set<string>;
  /** Refresh only: each job's score at the start check, by posting id. */
  unchangedSince: Map<
    string,
    { scoredAt: Date | null; contentHash: string | null }
  >;
  /**
   * Whether the tokens of a profile reading go into the run's usage (and
   * so its charge, unless the run is the free match): only when the start
   * check allowed the reading and some job is paid, never when every job
   * is refreshed for free (a platform upgrade).
   */
  readingBilled: boolean;
  /**
   * The postings a score write of this run updated: `scored` counts them,
   * not a job whose write was skipped (a refresh that met a newer score,
   * or a row gone).
   */
  scoredPostings: Set<string>;
  /** Aborted once the run's lease is lost. */
  controller: AbortController;
  /** The run's `skipped` after the start checks (before any extraction). */
  skippedAtStart: Prisma.InputJsonValue[];
}

/** What the finished chunks of a run add up to. */
interface ChunkTotals {
  scored: number;
  failedIds: string[];
  usage: TokenUsage[];
  cachedJobs: number;
}

/** A posting the run will score, as it will score it. */
interface RunJob {
  posting: JobPosting;
  listing: JobListing;
  contentHash: string;
  /** Refreshed for free (a refresh run's job outdated by the scorer). */
  free: boolean;
  /** Refresh only: its stored score at the start check. */
  unchangedSince?: { scoredAt: Date | null; contentHash: string | null };
}

/**
 * What the start check allowed for the profile reading: `wait` for a fresh
 * one, `claim` it (make the call when nobody else is), and whether its
 * tokens are `billed`.
 */
interface ReadingPlan {
  wait: boolean;
  claim: boolean;
  billed: boolean;
}

/** The start checks' outcome: the jobs to score, or a stop. */
type StartCheck =
  | {
      kind: 'score';
      jobs: RunJob[];
      skipped: Prisma.InputJsonValue[];
      reading: ReadingPlan;
    }
  | {
      kind: 'stop';
      status: Extract<MatchRunStatus, 'failed' | 'cancelled'>;
      error: MatchRunErrorCode;
    }
  | { kind: 'lost' };

/**
 * Whether the run's postings were chosen by the server (a `filters` or
 * `top` selection, or a search run), so a posting the user hid since is
 * left out. Postings the user listed by id are scored as asked.
 */
function isServerResolved(run: JobMatchRun): boolean {
  if (run.origin === 'auto' || run.origin === 'refresh') {
    return true;
  }
  const selection = run.selection;
  return (
    typeof selection === 'object' &&
    selection !== null &&
    !Array.isArray(selection) &&
    (selection.kind === 'filters' || selection.kind === 'top')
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
 *    `MatchingService.matchJobs` per chunk, which may wait for a fresh
 *    profile reading until one deadline per run ({@link READING_WAIT_MS}).
 *    As each job is evaluated its score, the `scored` increment, its usage
 *    and an `EXTRACTION_FAILED` skip are written in one guarded
 *    transaction, so progress is visible while it runs. After each chunk,
 *    in one guarded transaction, the chunk's scores again and the run
 *    totals summed over every finished chunk (`usage` included, with the
 *    tokens of a profile reading the chunk made, critic fix V2): totals
 *    only grow. The lease is checked between chunks.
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
    private readonly fingerprints: ProfileFingerprintService,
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
      fingerprint: await this.fingerprints.compute(run.auth0_user_id),
      readingDeadline: check.reading.wait
        ? Date.now() + READING_WAIT_MS
        : undefined,
      refresh: run.origin === 'refresh',
      unbilledJobIds: new Set(
        check.jobs.filter((job) => job.free).map((job) => job.listing.id),
      ),
      unchangedSince: new Map(
        check.jobs.flatMap((job) =>
          job.unchangedSince ? [[job.posting.id, job.unchangedSince]] : [],
        ),
      ),
      readingPollOnly: check.reading.wait && !check.reading.claim,
      readingBilled: check.reading.billed,
      scoredPostings: new Set(),
      controller,
      skippedAtStart: check.skipped,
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
      const result = await this.scoreChunk(context, chunk);
      if (!(await this.writeChunkFinal(context, result, totals))) {
        controller.abort(new RunLeaseLostError(run.id));
        this.logger.warn(
          `Match run ${run.id} stopped before a chunk's final write: its lease was lost`,
        );
        return;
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
    if (run.origin === 'auto' && !run.free) {
      const settings = await this.scoreSettings(run);
      if (!settings.autoScore) {
        return { kind: 'stop', status: 'cancelled', error: 'AUTO_SCORE_OFF' };
      }
      costLimits.push(settings.limitCents);
    }

    const [rows, states] = await Promise.all([
      this.postings.findByIds(run.posting_ids),
      this.prisma.userJobState.findMany({
        where: { auth0_user_id: userId, posting_id: { in: run.posting_ids } },
        select: {
          posting_id: true,
          custom_description: true,
          hidden_at: true,
          match_score: true,
          match_scored_at: true,
          match_content_hash: true,
          match_scorer_version: true,
        },
      }),
    ]);
    const refresh = run.origin === 'refresh';
    const postingById = new Map(rows.map((row) => [row.id, row]));
    const stateById = new Map(states.map((state) => [state.posting_id, state]));
    const serverResolved = isServerResolved(run);
    const skipped: Prisma.InputJsonValue[] = jsonArray(run.skipped);
    const candidates: Array<{
      posting: JobPosting;
      custom_description: string | null;
      free: boolean;
      unchangedSince?: RunJob['unchangedSince'];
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
          // A refresh is free while the job is still outdated by the
          // scorer, and writes only over the score it read here.
          free: refresh && outdatedByScorer({ ...state, posting }),
          ...(refresh
            ? {
                unchangedSince: {
                  scoredAt: state.match_scored_at,
                  contentHash: state.match_content_hash,
                },
              }
            : {}),
        });
      }
    }
    if (refresh) {
      // Free jobs first, so the cost limit never leaves one out.
      candidates.sort((a, b) => Number(b.free) - Number(a.free));
    }

    let scored = candidates;
    // The free match waits for the reading and records its tokens (it is
    // never charged); a paid run decides below.
    let reading: ReadingPlan = { wait: true, claim: true, billed: true };
    /** Nothing affordable is left: the run fails with `shortBy`. */
    let stopped = false;
    let estimate: number | null = null;
    let shortBy: Extract<
      SkippedPostingReason,
      'INSUFFICIENT_BALANCE' | 'COST_LIMIT'
    > = 'INSUFFICIENT_BALANCE';
    if (!run.free && candidates.length > 0) {
      const [priced, readingCall] = await Promise.all([
        this.pricing.price(
          candidates.map((candidate) => ({
            posting_id: candidate.posting.id,
            ...candidate,
          })),
          undefined,
          refresh
            ? {
                anyAge: true,
                freePostingIds: new Set(
                  candidates
                    .filter((candidate) => candidate.free)
                    .map((candidate) => candidate.posting.id),
                ),
              }
            : {},
        ),
        this.pricing.readingEstimate(userId),
      ]);
      // Only the running run of the other lane can be charged before this
      // one ends; queued runs start after it.
      const others = (
        await this.userState.activeRuns(this.prisma, userId)
      ).filter(
        (other) => other.lane !== run.lane && other.status === 'running',
      );
      // Never below 0: a free job always fits, whatever the other lane holds.
      const available = Math.max(
        0,
        (await this.billing.getBalanceCents(userId)) -
          (await this.userState.heldCents(this.prisma, userId, others)),
      );
      // A refresh never extracts: a job whose requirements left the cache
      // since it was queued is left out, never priced or charged.
      const kept = refresh
        ? candidates.filter((candidate, index) => {
            if (priced[index].cached) {
              return true;
            }
            skipped.push(
              skippedJson({
                postingId: candidate.posting.id,
                reason: 'EXTRACTION_FAILED',
              }),
            );
            return false;
          })
        : candidates;
      const keptPriced = refresh ? priced.filter((job) => job.cached) : priced;
      const costLimit = Math.min(...costLimits);
      shortBy = costLimit < available ? 'COST_LIMIT' : 'INSUFFICIENT_BALANCE';
      const budget = Math.min(available, costLimit);
      const prefixOf = (withReading: boolean) =>
        this.billing.largestAffordablePrefix(
          keptPriced,
          budget,
          keptPriced.length,
          { reading: withReading ? readingCall : null },
        );
      // A reading call is made, and billed, only when the agreed cost has
      // room for it with every job (a run queued before a profile edit is
      // not refused for it), or when every job is free (so is the reading).
      // Otherwise the run starts none: it waits, at no cost, for a reading
      // another lane or instance is making, or uses the stored one; an edit
      // during it is read by a later run.
      const allFree = keptPriced.every((job) => job.free);
      const readingNeeded = readingCall !== null;
      let prefix = prefixOf(readingNeeded);
      if (readingNeeded && !allFree && prefix.jobs < keptPriced.length) {
        prefix = prefixOf(false);
        reading = { wait: readingCall.underWay, claim: false, billed: false };
      } else {
        reading = {
          wait: readingNeeded,
          claim: readingNeeded,
          billed: readingNeeded,
        };
      }
      if (kept.length > 0 && prefix.jobs === 0) {
        stopped = true;
      }
      scored = kept.slice(0, prefix.jobs);
      estimate = prefix.costCents;
      reading = {
        ...reading,
        billed: reading.billed && scored.some((candidate) => !candidate.free),
      };
      for (const candidate of kept.slice(prefix.jobs)) {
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
      reading,
      jobs: scored.map(
        ({ posting, custom_description, free, unchangedSince }) => ({
          posting,
          listing: listingForUser(posting, custom_description),
          contentHash: contentHashForUser(posting, custom_description),
          free,
          ...(unchangedSince ? { unchangedSince } : {}),
        }),
      ),
    };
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

  /** `matchJobs` over one chunk, recording each job as it is evaluated. */
  private async scoreChunk(
    context: MatchRunContext,
    chunk: RunJob[],
  ): Promise<MatchJobsResult> {
    const { run } = context;
    // Events are written one at a time, in completion order. A failed event
    // write is logged; the chunk's final write reconciles the totals.
    let writes = Promise.resolve();
    const result = await this.matching.matchJobs(
      run.auth0_user_id,
      chunk.map((job) => job.listing),
      {
        signal: context.controller.signal,
        // A card scored on its own overtakes the extractions of bulk runs.
        priority: run.lane === 'single' ? 'high' : 'normal',
        // A run is background work: it may wait for a fresh profile
        // reading, so its scores use it.
        readingDeadline: context.readingDeadline,
        ...(context.readingPollOnly ? { readingPollOnly: true } : {}),
        ...(context.refresh
          ? {
              cachedRequirementsOnly: true,
              unbilledJobIds: context.unbilledJobIds,
            }
          : {}),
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
    return result;
  }

  /**
   * Writes one evaluated job: its score and, when that write updated the
   * row, the `scored` increment, or an `EXTRACTION_FAILED` skip, plus its
   * usage, all after the lease guard in one transaction. A lost lease
   * aborts the run instead.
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

      if (written || event.usage || !event.score) {
        const current = await tx.jobMatchRun.findUniqueOrThrow({
          where: { id: run.id },
          select: { usage: true, skipped: true },
        });
        const data: Prisma.JobMatchRunUpdateInput = written
          ? { scored: { increment: 1 } }
          : {};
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
   * every finished chunk (`totals`, updated here), with the tokens of a
   * profile reading the chunk made. `scored`, `skipped` and `usage` are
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
    // below (a refresh's event write already moved the row, so its final
    // write is a no-op).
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
      usage: [
        ...totals.usage,
        ...result.usage,
        ...(result.readingUsage && context.readingBilled
          ? [result.readingUsage]
          : []),
      ],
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
        fingerprint: context.fingerprint,
        contentHash:
          context.contentHashes.get(posting.id) ?? posting.content_hash,
        scoredAt,
        ...(context.unchangedSince.has(posting.id)
          ? { unchangedSince: context.unchangedSince.get(posting.id) }
          : {}),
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
