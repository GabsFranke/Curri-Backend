import { HttpException, Injectable } from '@nestjs/common';
import type { JobSearchRun, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { isUniqueViolation } from '../../shared/postings/job-postings.service';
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
import { EXCERPT_ONLY_WHERE } from '../core/custom-description.util';
import { FREE_MATCH_JOB_LIMIT } from '../core/jobs-dashboard.constants';
import { MAX_SEARCH_LOCATIONS } from '../draft/dto/draft.dto';
import {
  FREE_MATCH_UNAVAILABLE_REASONS,
  FreeMatchOutcomeDto,
  FreeMatchUnavailableReason,
  SearchRunStatus,
} from './dto/runs.dto';
import {
  AutoScoreService,
  autoScoreJson,
  notStartedAutoScore,
  type StoredAutoScoreOutcome,
} from './auto-score.service';
import { MatchRunsService } from './match-runs.service';
import {
  leaseExpiry,
  leaseHeld,
  RUN_WRITE_TX_TIMEOUT_MS,
  RunLeaseLostError,
  startHeartbeat,
} from './run-lease';
import { RunResultsWriter } from './run-results.writer';

/** The outcome stored when an automatic free match has nothing to score. */
export function noResultsFreeMatch(): Prisma.InputJsonObject {
  return {
    status: 'no_results',
    matchRunId: null,
    postingIds: [],
    reason: null,
  };
}

/**
 * The free match outcome stored for a run that requested it and stopped
 * (an error, or a lapsed lease) before it stored one. A started free match
 * is stored as soon as its match run exists, so here it did not start, or
 * it started in a moment this run could not record:
 * - `no_results` while the user's free match is still unclaimed, so it
 *   really is still available;
 * - otherwise `unavailable` with no reason, rather than claiming it is
 *   still available.
 */
export async function stoppedFreeMatch(
  prisma: PrismaService,
  userId: string,
): Promise<Prisma.InputJsonObject> {
  const claim = await prisma.jobsFreeMatchClaim.findUnique({
    where: { auth0_user_id: userId },
    select: { auth0_user_id: true },
  });
  if (claim === null) {
    return noResultsFreeMatch();
  }
  return {
    status: 'unavailable',
    matchRunId: null,
    postingIds: [],
    reason: null,
  };
}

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
 * 3. Records the postings in `user_job_states` and caps the user's feed
 *    (`RunResultsWriter.pruneFeed`) in one lease-guarded transaction, so a
 *    worker whose run was recovered (or deleted) writes nothing.
 * 4. `autoFreeMatch`: queues the one-time free match on the run's top
 *    postings with `expectFree` semantics (never a paid match), and stores
 *    a started one at once.
 * 5. Auto-score (the run snapshotted it on): queues a paid run over the
 *    new jobs passing the run's filters, after the free match so it runs
 *    first and leaves its postings out (`AutoScoreService.enqueueFor`,
 *    which stores its outcome at once).
 * 6. Compare-and-set to the terminal status with the run's counts and both
 *    outcomes.
 *
 * An unexpected error marks the run `failed` with `INTERNAL`, with the
 * free match outcome the worker already had, else {@link stoppedFreeMatch},
 * and the auto-score outcome it had, else `not_started`.
 */
@Injectable()
export class SearchRunWorker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobSearch: JobSearchService,
    private readonly writer: RunResultsWriter,
    private readonly matchRuns: MatchRunsService,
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
        ...(run.auto_free_match
          ? { free_match_outcome: await this.failedFreeMatch(run, progress) }
          : {}),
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
   * The free match outcome of a run that failed: the one this worker got,
   * when it got that far (a started free match is the truth even if it
   * could not be stored), else {@link stoppedFreeMatch}. When the claim
   * cannot be read either, `unavailable` with no reason, so the run still
   * ends and never claims the free match is still available.
   */
  private async failedFreeMatch(
    run: JobSearchRun,
    progress: RunProgress,
  ): Promise<Prisma.InputJsonObject> {
    if (progress.freeMatch) {
      return { ...progress.freeMatch };
    }
    try {
      return await stoppedFreeMatch(this.prisma, run.auth0_user_id);
    } catch (error) {
      this.logger.warn(
        `Search run ${run.id}: could not read the free match claim: ${errorMessage(error)}`,
      );
      return {
        status: 'unavailable',
        matchRunId: null,
        postingIds: [],
        reason: null,
      };
    }
  }

  /**
   * @param progress - receives the free match outcome as soon as there is
   *   one, for {@link failedFreeMatch} if a later step throws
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
      },
    );
    if (signal.aborted) {
      this.logger.warn(`Search run ${run.id} stopped: its lease was lost`);
      return;
    }

    const postingIds = result.postings.map((posting) => posting.id);
    const newPostings = await this.prisma.$transaction(
      async (tx) => {
        const now = new Date();
        const guard = await tx.jobSearchRun.updateMany({
          where: { id: run.id, ...leaseHeld(now) },
          data: { lease_expires_at: leaseExpiry(now) },
        });
        if (guard.count === 0) {
          return null;
        }
        const added = await this.writer.recordSearchResults(
          tx,
          run.auth0_user_id,
          run.id,
          postingIds,
          foundAt,
          result.copies,
        );
        await this.writer.pruneFeed(tx, run.auth0_user_id);
        return added;
      },
      { timeout: RUN_WRITE_TX_TIMEOUT_MS },
    );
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
    const freeMatch = run.auto_free_match
      ? await this.startFreeMatch(run)
      : undefined;
    progress.freeMatch = freeMatch;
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
      ...(freeMatch ? { free_match_outcome: { ...freeMatch } } : {}),
      ...(autoScore ? { auto_score_outcome: autoScoreJson(autoScore) } : {}),
    });
  }

  /**
   * The automatic free match: the run's top {@link FREE_MATCH_JOB_LIMIT}
   * postings by relevance that are neither hidden nor applied (so in view
   * all) and not only a short excerpt ({@link EXCERPT_ONLY_WHERE}: never
   * scored, so the free match does not spend its places on them), queued
   * through
   * `MatchRunsService.startFreeMatch` (`expectFree`, so never a paid
   * match). It is queued before the run's auto-score run, so it runs first.
   * A refusal becomes `unavailable` with its reason; when every one of
   * them is already queued or scoring it is `no_results` (the free match
   * stays unclaimed). A free match this run already queued (a second
   * worker of the same run) is reported as started.
   *
   * A started free match is stored on the run at once, not only when the
   * run finishes, so a run recovered from then on (its lease lapsed) keeps
   * `started` with the match run id. The write is by id alone: the match
   * run exists either way, so it also corrects a run recovered meanwhile.
   * If it fails, `finish` still stores the outcome.
   */
  private async startFreeMatch(
    run: JobSearchRun,
  ): Promise<FreeMatchOutcomeDto> {
    const chosen = await this.prisma.userJobState.findMany({
      where: {
        auth0_user_id: run.auth0_user_id,
        last_run_id: run.id,
        hidden_at: null,
        applied_at: null,
        NOT: EXCERPT_ONLY_WHERE,
      },
      orderBy: { relevance_rank: 'asc' },
      take: FREE_MATCH_JOB_LIMIT,
      select: { posting_id: true },
    });
    const postingIds = chosen.map((row) => row.posting_id);
    if (postingIds.length === 0) {
      return {
        status: 'no_results',
        matchRunId: null,
        postingIds: [],
        reason: null,
      };
    }

    let started: FreeMatchOutcomeDto;
    try {
      const matchRunId = await this.queueFreeMatch(run, postingIds);
      started = { status: 'started', matchRunId, postingIds, reason: null };
    } catch (error) {
      if (errorCode(error) === 'NOTHING_TO_SCORE') {
        return {
          status: 'no_results',
          matchRunId: null,
          postingIds,
          reason: null,
        };
      }
      const reason = unavailableReason(error);
      if (!reason) {
        this.logger.error(
          `Search run ${run.id}: the free match could not start: ${errorMessage(error)}`,
          error instanceof Error ? error.stack : undefined,
        );
      }
      return { status: 'unavailable', matchRunId: null, postingIds, reason };
    }

    try {
      await this.prisma.jobSearchRun.updateMany({
        where: { id: run.id },
        data: { free_match_outcome: { ...started } },
      });
    } catch (error) {
      this.logger.warn(
        `Search run ${run.id}: could not store the started free match yet: ${errorMessage(error)}`,
      );
    }
    return started;
  }

  /**
   * Queues the free match of `run` and returns its match run id; a free
   * match already queued for this run (`job_match_runs_search_run_id_free_key`)
   * is returned instead.
   */
  private async queueFreeMatch(
    run: JobSearchRun,
    postingIds: string[],
  ): Promise<string> {
    try {
      const matchRun = await this.matchRuns.startFreeMatch(
        run.auth0_user_id,
        postingIds,
        run.id,
      );
      return matchRun.id;
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
      const existing = await this.prisma.jobMatchRun.findFirst({
        where: { search_run_id: run.id, free: true },
        select: { id: true },
      });
      if (!existing) {
        throw error;
      }
      return existing.id;
    }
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
  /** The automatic free match outcome, once the worker has one. */
  freeMatch?: FreeMatchOutcomeDto;
  /** The auto-score outcome, once the worker has one. */
  autoScore?: StoredAutoScoreOutcome;
}

/** The `code` of a jobs error, or null for others. */
function errorCode(error: unknown): unknown {
  if (!(error instanceof HttpException)) {
    return null;
  }
  const body = error.getResponse();
  return typeof body === 'object' && body !== null && 'code' in body
    ? (body as { code: unknown }).code
    : null;
}

/** The `FreeMatchOutcome.reason` of a jobs error, or null for others. */
function unavailableReason(error: unknown): FreeMatchUnavailableReason | null {
  const code = errorCode(error);
  return (
    FREE_MATCH_UNAVAILABLE_REASONS.find((reason) => reason === code) ?? null
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
