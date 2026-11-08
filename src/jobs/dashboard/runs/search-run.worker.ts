import { Injectable } from '@nestjs/common';
import { Prisma, type JobSearchRun } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import type { SearchClient } from '../../interfaces/job-provider.interface';
import {
  jsonStringArray,
  toCountryList,
  toSearchFiltersDto,
} from '../../dto/job.mappers';
import {
  JobSearchService,
  searchesPerLocation,
} from '../../shared/services/job-search.service';
import {
  SEARCH_RUN_PROVIDER_TIMEOUT_MS,
  type FetchPostingsResult,
} from '../../types/job-search.types';
import { MAX_SEARCH_LOCATIONS } from '../draft/dto/draft.dto';
import { SearchRunStatus } from './dto/runs.dto';
import {
  AutoScoreService,
  autoScoreJson,
  notStartedAutoScore,
  type StoredAutoScoreOutcome,
} from './auto-score.service';
import {
  leaseExpiry,
  leaseHeld,
  RUN_WRITE_TX_TIMEOUT_MS,
  RunLeaseLostError,
  startHeartbeat,
} from './run-lease';
import { RunResultsWriter } from './run-results.writer';

/**
 * Status of a search run from its fetch (contract 3.4):
 * - `failed`: something failed and no provider task or query-log hit
 *   succeeded (this covers "no provider registered or configured" and
 *   "every task failed");
 * - `partial`: some tasks failed for a reason other than `not_configured`
 *   and at least one succeeded, whether or not it found jobs (so a partial
 *   run may have 0 postings);
 * - `completed`: otherwise. A source that answered with no job succeeded,
 *   and `not_configured` failures (a server configuration fault, only
 *   logged) never make a run `partial` on their own.
 */
export function searchRunStatus(
  result: Pick<FetchPostingsResult, 'failures' | 'succeededTasks'>,
): SearchRunStatus {
  if (result.failures.length > 0 && result.succeededTasks === 0) {
    return 'failed';
  }
  return result.failures.some((failure) => failure.reason !== 'not_configured')
    ? 'partial'
    : 'completed';
}

/**
 * Executes one search run (D5) in the background.
 *
 * 1. Claims the `queued` run (compare-and-set to `running`) with ONE
 *    timestamp used as `started_at` and as the `foundAt` of every posting
 *    it records (critic fix V11), and renews the lease every 15 s.
 * 2. `JobSearchService.fetchPostings` over the snapshot queries, each once
 *    per snapshot Location (`searchesPerLocation`): query-log hits reuse
 *    stored postings, misses call the providers with the longer background
 *    budget ({@link SEARCH_RUN_PROVIDER_TIMEOUT_MS}).
 *    While the sources answer, the search hands over what it has so far
 *    (`FetchPostingsOptions.onPartial`, at most every two seconds) and each
 *    such partial result is recorded as in step 3 (and sets the run's
 *    `postings_found`), so the jobs show in the feed as they arrive; a
 *    partial write does not cap the feed.
 * 3. Records the final postings in `user_job_states` and caps the user's feed
 *    (`RunResultsWriter.pruneFeed`) in one lease-guarded transaction, so a
 *    worker whose run was recovered (or deleted) writes nothing. The run's
 *    `new_postings` is then counted: the user's rows with this run and the
 *    run's timestamp as their first find, however many writes made them.
 * 4. Auto-score (the run snapshotted it on): queues a run over the new
 *    jobs passing the run's filters, free while the user has free scores
 *    left, else paid up to the limit (`AutoScoreService.enqueueFor`, which
 *    stores its outcome at once). A search run never starts a free match
 *    by itself (`auto_free_match` is no longer set).
 * 5. Compare-and-set to the terminal status with the run's counts and the
 *    auto-score outcome.
 *
 * An unexpected error marks the run `failed` with `INTERNAL`, with the
 * auto-score outcome the worker already had, else `not_started`.
 */
@Injectable()
export class SearchRunWorker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobSearch: JobSearchService,
    private readonly writer: RunResultsWriter,
    private readonly autoScore: AutoScoreService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Runs the search run `runId` if it is still `queued`.
   *
   * @param client - the end user who started the run, from the request
   *   (kept in memory for this run only; providers that require one are
   *   skipped without it)
   */
  async run(runId: string, client?: SearchClient): Promise<void> {
    const startedAt = new Date();
    const claimed = await this.prisma.jobSearchRun.updateMany({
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
    const run = await this.prisma.jobSearchRun.findUnique({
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
          `Lease renewal of search run ${runId} failed: ${errorMessage(error)}`,
        ),
    });

    const progress: RunProgress = {};
    try {
      await this.execute(run, startedAt, controller.signal, client, progress);
    } catch (error) {
      this.logger.error(
        `Search run ${runId} failed: ${errorMessage(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      await this.finish(run, {
        status: 'failed',
        error: 'INTERNAL',
        ...(run.auto_score
          ? {
              auto_score_outcome: autoScoreJson(
                progress.autoScore ?? notStartedAutoScore(run),
              ),
            }
          : {}),
      });
    } finally {
      heartbeat.stop();
    }
  }

  /**
   * @param progress - receives the auto-score outcome as soon as there is
   *   one, for the failure handling of {@link run} if a later step throws
   */
  private async execute(
    run: JobSearchRun,
    foundAt: Date,
    signal: AbortSignal,
    client: SearchClient | undefined,
    progress: RunProgress,
  ): Promise<void> {
    const filters = toSearchFiltersDto(run.filters) ?? {};
    const result = await this.jobSearch.fetchPostings(
      searchesPerLocation(
        jsonStringArray(run.queries),
        filters,
        toCountryList(run.locations, MAX_SEARCH_LOCATIONS),
      ),
      {
        refresh: run.refresh,
        providerTimeoutMs: SEARCH_RUN_PROVIDER_TIMEOUT_MS,
        budgetUserId: run.auth0_user_id,
        ...(client ? { client } : {}),
        // What has arrived so far goes to the inbox while the slower sites
        // are still answering. A lost lease is left to the heartbeat, which
        // aborts the signal.
        onPartial: async (partial) => {
          if (!signal.aborted) {
            await this.writeResults(run, foundAt, partial);
          }
        },
      },
    );
    if (signal.aborted) {
      this.logger.warn(`Search run ${run.id} stopped: its lease was lost`);
      return;
    }

    const postingIds = result.postings.map((posting) => posting.id);
    const newPostings = await this.writeResults(run, foundAt, result, {
      final: true,
    });
    if (newPostings === null) {
      this.logger.warn(
        `Search run ${run.id} stopped before recording results: its lease was lost`,
      );
      return;
    }

    if (signal.aborted) {
      this.logger.warn(`Search run ${run.id} stopped: its lease was lost`);
      return;
    }
    if (run.auto_score && signal.aborted) {
      this.logger.warn(`Search run ${run.id} stopped: its lease was lost`);
      return;
    }
    const autoScore = run.auto_score
      ? await this.autoScore.enqueueFor(run)
      : undefined;
    progress.autoScore = autoScore;

    await this.finish(run, {
      status: searchRunStatus(result),
      provider_calls: result.providerCalls,
      postings_found: postingIds.length,
      new_postings: newPostings,
      failures: result.failures.map((failure) => ({
        provider: failure.provider,
        query: failure.query,
        reason: failure.reason,
      })),
      ...(autoScore ? { auto_score_outcome: autoScoreJson(autoScore) } : {}),
    });
  }

  /**
   * Records `found` (all the run has found so far, or its final result) in
   * the user's feed in one lease-guarded transaction that also renews the
   * lease and sets the run's `postings_found`. Only the final write caps the
   * feed: a partial prune could delete an older plain row that a later write
   * of the same run then records again as new. A transaction that loses to a
   * write conflict or deadlock (Prisma `P2034`) is run once more; any other
   * error, or a second conflict, is thrown.
   *
   * @returns how many rows the run has added to the feed so far (rows of the
   *   user with this run and `foundAt` as their first find), or null when the
   *   lease was lost and nothing was written
   */
  private async writeResults(
    run: JobSearchRun,
    foundAt: Date,
    found: Pick<FetchPostingsResult, 'postings' | 'copies'>,
    { final = false }: { final?: boolean } = {},
  ): Promise<number | null> {
    const write = () => this.writeResultsOnce(run, foundAt, found, final);
    try {
      return await write();
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2034'
      ) {
        throw error;
      }
      // A write conflict or deadlock (a match run scoring rows of the same
      // user meanwhile): the transaction rolled back whole, so it is run
      // once more.
      this.logger.warn(
        `Search run ${run.id}: results write lost to a conflict, trying again`,
      );
      return write();
    }
  }

  private writeResultsOnce(
    run: JobSearchRun,
    foundAt: Date,
    found: Pick<FetchPostingsResult, 'postings' | 'copies'>,
    final: boolean,
  ): Promise<number | null> {
    return this.prisma.$transaction(
      async (tx) => {
        const now = new Date();
        const guard = await tx.jobSearchRun.updateMany({
          where: { id: run.id, ...leaseHeld(now) },
          data: {
            lease_expires_at: leaseExpiry(now),
            postings_found: found.postings.length,
          },
        });
        if (guard.count === 0) {
          return null;
        }
        await this.writer.recordSearchResults(
          tx,
          run.auth0_user_id,
          run.id,
          found.postings.map((posting) => posting.id),
          foundAt,
          found.copies,
        );
        if (final) {
          await this.writer.pruneFeed(tx, run.auth0_user_id);
        }
        return tx.userJobState.count({
          where: {
            auth0_user_id: run.auth0_user_id,
            last_run_id: run.id,
            first_found_at: foundAt,
          },
        });
      },
      { timeout: RUN_WRITE_TX_TIMEOUT_MS },
    );
  }

  /** Compare-and-set from `running` to the terminal status in `data`. */
  private async finish(
    run: JobSearchRun,
    data: Prisma.JobSearchRunUpdateManyMutationInput & {
      status: SearchRunStatus;
    },
  ): Promise<void> {
    const finished = await this.prisma.jobSearchRun.updateMany({
      where: { id: run.id, status: 'running' },
      data: { ...data, finished_at: new Date(), lease_expires_at: null },
    });
    if (finished.count === 0) {
      this.logger.warn(
        `Search run ${run.id} finished after it was recovered; result dropped`,
      );
    }
  }

  private async renewLease(runId: string): Promise<number> {
    const now = new Date();
    const renewed = await this.prisma.jobSearchRun.updateMany({
      where: { id: runId, ...leaseHeld(now) },
      data: { lease_expires_at: leaseExpiry(now) },
    });
    return renewed.count;
  }
}

/** What a run has done so far that its failure handling needs. */
interface RunProgress {
  /** The auto-score outcome, once the worker has one. */
  autoScore?: StoredAutoScoreOutcome;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
