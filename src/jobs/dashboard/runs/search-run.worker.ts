import { HttpException, Injectable } from '@nestjs/common';
import type { JobSearchRun, Prisma } from '@prisma/client';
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
import { FREE_MATCH_JOB_LIMIT } from '../core/jobs-dashboard.constants';
import { MAX_SEARCH_LOCATIONS } from '../draft/dto/draft.dto';
import {
  FREE_MATCH_UNAVAILABLE_REASONS,
  FreeMatchOutcomeDto,
  FreeMatchUnavailableReason,
  SearchRunStatus,
} from './dto/runs.dto';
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
 * 4. `autoFreeMatch`: starts the one-time free match on the run's top
 *    postings with `expectFree` semantics (never a paid match), and stores
 *    a started one at once.
 * 5. Compare-and-set to the terminal status with the run's counts.
 *
 * An unexpected error marks the run `failed` with `INTERNAL`; a run that
 * requested the free match and stored no outcome gets
 * {@link stoppedFreeMatch}.
 */
@Injectable()
export class SearchRunWorker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobSearch: JobSearchService,
    private readonly writer: RunResultsWriter,
    private readonly matchRuns: MatchRunsService,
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

    try {
      await this.execute(run, startedAt, controller.signal, client);
    } catch (error) {
      this.logger.error(
        `Search run ${runId} failed: ${errorMessage(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      await this.finish(run, {
        status: 'failed',
        error: 'INTERNAL',
        ...(run.auto_free_match ? await this.unstoredFreeMatch(run) : {}),
      });
    } finally {
      heartbeat.stop();
    }
  }

  /**
   * The free match outcome to write for a run that failed: nothing when
   * one is stored already (a started free match is stored as soon as its
   * match run exists), else {@link stoppedFreeMatch}.
   */
  private async unstoredFreeMatch(
    run: JobSearchRun,
  ): Promise<{ free_match_outcome?: Prisma.InputJsonObject }> {
    const stored = await this.prisma.jobSearchRun.findUnique({
      where: { id: run.id },
      select: { free_match_outcome: true },
    });
    if (stored?.free_match_outcome != null) {
      return {};
    }
    return {
      free_match_outcome: await stoppedFreeMatch(
        this.prisma,
        run.auth0_user_id,
      ),
    };
  }

  private async execute(
    run: JobSearchRun,
    foundAt: Date,
    signal: AbortSignal,
    client: SearchClient | undefined,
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
    });
  }

  /**
   * The automatic free match: the run's top {@link FREE_MATCH_JOB_LIMIT}
   * postings by relevance that are not hidden, through
   * `MatchRunsService.start` with `expectFree`, so it never starts a paid
   * match. A refusal becomes `unavailable` with its reason.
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
      const matchRun = await this.matchRuns.start(run.auth0_user_id, {
        postingIds,
        expectFree: true,
      });
      started = {
        status: 'started',
        matchRunId: matchRun.id,
        postingIds,
        reason: null,
      };
    } catch (error) {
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

/** The `FreeMatchOutcome.reason` of a jobs error, or null for others. */
function unavailableReason(error: unknown): FreeMatchUnavailableReason | null {
  if (!(error instanceof HttpException)) {
    return null;
  }
  const body = error.getResponse();
  const code =
    typeof body === 'object' && body !== null && 'code' in body
      ? (body as { code: unknown }).code
      : null;
  return (
    FREE_MATCH_UNAVAILABLE_REASONS.find((reason) => reason === code) ?? null
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
