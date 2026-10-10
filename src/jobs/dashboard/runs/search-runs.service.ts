import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { type JobSearchRun, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import type { SearchClient } from '../../interfaces/job-provider.interface';
import { LoggerService } from '../../../logger/logger.service';
import {
  jsonStringArray,
  toCountryList,
  toSearchFiltersDto,
  toSearchRunDto,
} from '../../dto/job.mappers';
import {
  jobsHttpError,
  mapJobsError,
  runNotFound,
} from '../../dto/jobs-http-errors';
import { isUniqueViolation } from '../../shared/postings/job-postings.service';
import { JobSearchService } from '../../shared/services/job-search.service';
import { PROFILE_SECTIONS_REQUIRED } from '../core/jobs-dashboard.constants';
import { MAX_SEARCH_LOCATIONS } from '../draft/dto/draft.dto';
import { JobsUserStateService } from '../jobs-user-state.service';
import { toScoreSettings } from '../settings/score-settings.util';
import { autoScoreJson, recoveredAutoScore } from './auto-score.service';
import { ACTIVE_RUN_STATUSES, SearchRunDto } from './dto/runs.dto';
import { JobRunScheduler } from './job-run.scheduler';
import { leaseExpiry, leaseLapsed } from './run-lease';
import { SearchRunWorker, stoppedFreeMatch } from './search-run.worker';

/** `POST search-runs` input (contract 3.2 `StartSearchRunRequest`). */
export interface StartSearchRunInput {
  refresh?: boolean;
  autoFreeMatch?: boolean;
}

/**
 * Search runs (contract 3.3, 3.4; D3, D5): start and read. A run snapshots
 * the server-side draft and the auto-score settings, reserves the user's
 * provider budget for the query-log misses and runs {@link SearchRunWorker}
 * in the background. Every read and start first recovers the user's runs
 * whose worker died.
 */
@Injectable()
export class SearchRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobSearch: JobSearchService,
    private readonly worker: SearchRunWorker,
    private readonly scheduler: JobRunScheduler,
    private readonly userState: JobsUserStateService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * `POST search-runs`: returns the `queued` run (202).
   *
   * 1. Recovers the user's stale runs.
   * 2. 400 `DRAFT_EMPTY` when the draft has no query, then 400
   *    `LOCATION_REQUIRED` when it has no Location.
   * 3. 409 `SEARCH_IN_PROGRESS` (`details.runId`) when a run is active:
   *    read before the insert, and on a `P2002` from the one-active index.
   * 4. Inserts the `queued` run with a lease and snapshots of the draft
   *    queries, filters and Locations, and of auto-score and its limit
   *    (the consent of this search). With auto-score on, the run also
   *    starts the free match whenever it is available, so the free match
   *    is always used before any paid auto-scoring.
   * 5. Reserves each provider's budget for its query-log misses, one task
   *    per provider, query and Location (every task with `refresh`) that
   *    would make a request. Over any budget the run is deleted: 429
   *    `PROVIDER_BUDGET_EXCEEDED` with `details.retryAfterSeconds`.
   * 6. Schedules the worker with `client`, the end user who asked (in
   *    memory only, never stored).
   */
  async start(
    userId: string,
    input: StartSearchRunInput,
    client?: SearchClient,
  ): Promise<SearchRunDto> {
    await this.recoverExpired(userId);

    const settings = await this.prisma.jobsUserSettings.findUnique({
      where: { auth0_user_id: userId },
      select: {
        draft_queries: true,
        draft_filters: true,
        draft_locations: true,
        auto_score: true,
        auto_score_limit_cents: true,
        score_settings_updated_at: true,
      },
    });
    const queries = jsonStringArray(settings?.draft_queries ?? []).filter(
      (query) => query.trim() !== '',
    );
    if (queries.length === 0) {
      throw jobsHttpError(
        'DRAFT_EMPTY',
        HttpStatus.BAD_REQUEST,
        'Add at least one search query before searching.',
      );
    }
    const locations = toCountryList(
      settings?.draft_locations ?? [],
      MAX_SEARCH_LOCATIONS,
    );
    if (locations.length === 0) {
      throw jobsHttpError(
        'LOCATION_REQUIRED',
        HttpStatus.BAD_REQUEST,
        'Add a location to search.',
      );
    }
    const filters = toSearchFiltersDto(settings?.draft_filters ?? {}) ?? {};
    const refresh = input.refresh === true;
    const scoring = toScoreSettings(settings);

    const run = await this.insertRun(userId, {
      queries,
      filters: { ...filters },
      locations,
      refresh,
      autoFreeMatch:
        input.autoFreeMatch === true ||
        (scoring.autoScore && (await this.freeMatchAvailable(userId))),
      autoScoreLimitCents: scoring.autoScore ? scoring.limitCents : null,
    });

    try {
      const misses = await this.jobSearch.countProviderMissesBySource(
        queries,
        filters,
        refresh,
        locations,
        { hasClient: !!client },
      );
      this.jobSearch.reserveProviderCalls(userId, misses);
    } catch (error) {
      await this.prisma.jobSearchRun.deleteMany({
        where: { id: run.id, status: 'queued' },
      });
      throw mapJobsError(error);
    }

    const runId = run.id;
    this.scheduler.schedule(`Search run ${runId}`, () =>
      this.worker.run(runId, client),
    );
    return toSearchRunDto(run);
  }

  /** `GET search-runs/latest`: the user's newest run, or null. */
  async getLatest(userId: string): Promise<SearchRunDto | null> {
    await this.recoverExpired(userId);
    const run = await this.prisma.jobSearchRun.findFirst({
      where: { auth0_user_id: userId },
      orderBy: { created_at: 'desc' },
    });
    return run ? this.toDto(run) : null;
  }

  /**
   * `GET search-runs/:runId`.
   *
   * @throws 404 `RUN_NOT_FOUND` for an unknown run or another user's
   */
  async get(userId: string, runId: string): Promise<SearchRunDto> {
    await this.recoverExpired(userId);
    const run = await this.prisma.jobSearchRun.findFirst({
      where: { id: runId, auth0_user_id: userId },
    });
    if (!run) {
      throw runNotFound();
    }
    return this.toDto(run);
  }

  /** Whether the user's one-time free match is available now. */
  private async freeMatchAvailable(userId: string): Promise<boolean> {
    const [used, sections] = await Promise.all([
      this.userState.isFreeMatchUsed(userId),
      this.userState.countFilledSections(userId),
    ]);
    return !used && sections >= PROFILE_SECTIONS_REQUIRED;
  }

  /**
   * Wire `SearchRun`, with `autoScore.run` read now from the auto-score
   * match run (one primary-key read).
   */
  private async toDto(run: JobSearchRun): Promise<SearchRunDto> {
    const outcome = run.auto_score_outcome;
    const matchRunId =
      typeof outcome === 'object' &&
      outcome !== null &&
      !Array.isArray(outcome) &&
      typeof outcome.matchRunId === 'string'
        ? outcome.matchRunId
        : null;
    const autoScoreRun = matchRunId
      ? await this.prisma.jobMatchRun.findUnique({
          where: { id: matchRunId },
          select: {
            status: true,
            scored: true,
            skipped: true,
            cost_cents: true,
            charged_at: true,
          },
        })
      : null;
    return toSearchRunDto(run, autoScoreRun);
  }

  /**
   * Marks the user's `queued`/`running` runs whose lease is missing or
   * expired as `failed` with `INTERRUPTED` (per-run compare-and-set). A run
   * that requested the free match keeps a stored outcome (a started free
   * match is stored as soon as its match run exists); without one it gets
   * {@link stoppedFreeMatch} (`no_results` only while the free match is
   * unclaimed), so clients never wait on it. Likewise a run with
   * auto-score on keeps a stored auto-score outcome, and without one gets
   * {@link recoveredAutoScore} (`queued` with the auto-score run it queued,
   * else `not_started`).
   *
   * The outcomes are read before the update, so a worker may store one in
   * between: the update that writes outcomes also requires that none of
   * them is stored, and when it misses, a status-only compare-and-set
   * follows, then each outcome still missing is filled where none is
   * stored, which keeps the worker's.
   */
  async recoverExpired(userId: string, now: Date = new Date()): Promise<void> {
    const lapsed = await this.prisma.jobSearchRun.findMany({
      where: { auth0_user_id: userId, ...leaseLapsed(now) },
      select: {
        id: true,
        filters: true,
        auto_free_match: true,
        free_match_outcome: true,
        auto_score: true,
        auto_score_limit_cents: true,
        auto_score_outcome: true,
      },
    });
    for (const run of lapsed) {
      const where = { id: run.id, ...leaseLapsed(now) };
      const interrupted = {
        status: 'failed',
        error: 'INTERRUPTED',
        finished_at: now,
        lease_expires_at: null,
      };
      const freeMatch =
        run.auto_free_match && run.free_match_outcome === null
          ? await stoppedFreeMatch(this.prisma, userId)
          : null;
      const autoScore =
        run.auto_score && run.auto_score_outcome === null
          ? autoScoreJson(await recoveredAutoScore(this.prisma, run))
          : null;
      let recovered = { count: 0 };
      if (freeMatch || autoScore) {
        recovered = await this.prisma.jobSearchRun.updateMany({
          where: {
            ...where,
            ...(freeMatch
              ? { free_match_outcome: { equals: Prisma.DbNull } }
              : {}),
            ...(autoScore
              ? { auto_score_outcome: { equals: Prisma.DbNull } }
              : {}),
          },
          data: {
            ...interrupted,
            ...(freeMatch ? { free_match_outcome: freeMatch } : {}),
            ...(autoScore ? { auto_score_outcome: autoScore } : {}),
          },
        });
      }
      if (recovered.count === 0) {
        recovered = await this.prisma.jobSearchRun.updateMany({
          where,
          data: interrupted,
        });
        if (recovered.count === 1 && freeMatch) {
          await this.prisma.jobSearchRun.updateMany({
            where: {
              id: run.id,
              free_match_outcome: { equals: Prisma.DbNull },
            },
            data: { free_match_outcome: freeMatch },
          });
        }
        if (recovered.count === 1 && autoScore) {
          await this.prisma.jobSearchRun.updateMany({
            where: {
              id: run.id,
              auto_score_outcome: { equals: Prisma.DbNull },
            },
            data: { auto_score_outcome: autoScore },
          });
        }
      }
      if (recovered.count === 1) {
        this.logger.warn(
          `Search run ${run.id} of user ${userId} was interrupted`,
        );
      }
    }
  }

  /**
   * Inserts the `queued` run. The active run is read first so the 409
   * carries its id; a concurrent insert that wins the one-active index
   * surfaces as `P2002` and is answered with a fresh read.
   */
  private async insertRun(
    userId: string,
    snapshot: {
      queries: string[];
      filters: Prisma.InputJsonObject;
      locations: string[];
      refresh: boolean;
      autoFreeMatch: boolean;
      /** The auto-score limit snapshot; null when auto-score is off. */
      autoScoreLimitCents: number | null;
    },
  ): Promise<JobSearchRun> {
    const active = await this.findActiveId(userId);
    if (active) {
      throw searchInProgress(active);
    }
    const now = new Date();
    try {
      return await this.prisma.jobSearchRun.create({
        data: {
          auth0_user_id: userId,
          status: 'queued',
          queries: snapshot.queries,
          filters: snapshot.filters,
          locations: snapshot.locations,
          refresh: snapshot.refresh,
          auto_free_match: snapshot.autoFreeMatch,
          auto_score: snapshot.autoScoreLimitCents !== null,
          auto_score_limit_cents: snapshot.autoScoreLimitCents,
          lease_expires_at: leaseExpiry(now),
        },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
      throw searchInProgress(await this.findActiveId(userId));
    }
  }

  private async findActiveId(userId: string): Promise<string | null> {
    const active = await this.prisma.jobSearchRun.findFirst({
      where: {
        auth0_user_id: userId,
        status: { in: [...ACTIVE_RUN_STATUSES] },
      },
      orderBy: { created_at: 'desc' },
      select: { id: true },
    });
    return active?.id ?? null;
  }
}

/** 409 `SEARCH_IN_PROGRESS`, with `details.runId` of the active run. */
function searchInProgress(runId: string | null): HttpException {
  return jobsHttpError(
    'SEARCH_IN_PROGRESS',
    HttpStatus.CONFLICT,
    'A search is already running for this account.',
    runId ? { runId } : undefined,
  );
}
