import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { JobMatchRun, JobPosting, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { toMatchRunDto } from '../../dto/job.mappers';
import {
  jobNotFoundError,
  jobsHttpError,
  runNotFound,
} from '../../dto/jobs-http-errors';
import {
  JobCacheService,
  KEYWORD_FALLBACK_MODEL,
} from '../../shared/cache/job-cache.service';
import { isUniqueViolation } from '../../shared/postings/job-postings.service';
import {
  FREE_MATCH_JOB_LIMIT,
  PAID_MATCH_JOB_LIMIT,
  PROFILE_SECTIONS_REQUIRED,
} from '../core/jobs-dashboard.constants';
import {
  contentHashForUser,
  listingForUser,
} from '../core/custom-description.util';
import { JobsBillingService, MatchJobsToPrice } from '../jobs-billing.service';
import { JobsUserStateService } from '../jobs-user-state.service';
import {
  ACTIVE_RUN_STATUSES,
  MatchEstimateDto,
  MatchRunDto,
  SkippedPostingDto,
} from './dto/runs.dto';
import { JobRunScheduler } from './job-run.scheduler';
import { MatchRunSettlementService } from './match-run-settlement.service';
import { MatchRunWorker } from './match-run.worker';
import { leaseExpiry } from './run-lease';

/** `POST match-runs` input (contract 3.2 `StartMatchRunRequest`). */
export interface StartMatchRunInput {
  postingIds: string[];
  /** Only run as the free match; never fall back to a paid one. */
  expectFree?: boolean;
}

/**
 * Match runs (contract 3.3, 3.4; D5, D6): estimate, start, read. Starting
 * validates, reserves (free claim, balance pre-check, the billed-operation
 * lock), inserts a `queued` run with a lease and schedules
 * {@link MatchRunWorker}. Every read and start first recovers the user's
 * runs whose worker died.
 */
@Injectable()
export class MatchRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userState: JobsUserStateService,
    private readonly billing: JobsBillingService,
    private readonly jobCache: JobCacheService,
    private readonly settlement: MatchRunSettlementService,
    private readonly worker: MatchRunWorker,
    private readonly scheduler: JobRunScheduler,
  ) {}

  /**
   * `POST match-runs/estimate`. Makes no LLM and no provider call.
   *
   * @throws 404 `JOB_NOT_FOUND` when none of the postings is in the feed
   */
  async estimate(
    userId: string,
    postingIds: string[],
  ): Promise<MatchEstimateDto> {
    const states = await this.findStates(userId, unique(postingIds));
    if (states.length === 0) {
      throw jobNotFoundError();
    }
    const [freeMatchUsed, profileSectionsFilled, balanceCents, toPrice] =
      await Promise.all([
        this.userState.isFreeMatchUsed(userId),
        this.userState.countFilledSections(userId),
        this.billing.getBalanceCents(userId),
        this.jobsToPrice(states),
      ]);

    const freeMatchEligible =
      profileSectionsFilled >= PROFILE_SECTIONS_REQUIRED;
    const free = !freeMatchUsed && freeMatchEligible;
    const estimatedCostCents = free
      ? 0
      : this.billing.estimateMatchCostCents(toPrice);

    return {
      totalJobs: states.length,
      cachedJobs: toPrice.cached.length,
      uncachedJobs: states.length - toPrice.cached.length,
      alreadyScoredJobs: states.filter(
        (state) => state.match_scored_at !== null,
      ).length,
      free,
      freeMatchUsed,
      freeMatchEligible,
      profileSectionsFilled,
      maxJobs: free ? FREE_MATCH_JOB_LIMIT : PAID_MATCH_JOB_LIMIT,
      estimatedCostCents,
      balanceCents,
      sufficientBalance: free || balanceCents >= estimatedCostCents,
    };
  }

  /**
   * `POST match-runs` (contract 3.4 "Match runs"): returns the `queued` run
   * (202) and scores it in the background.
   *
   * 1. Recovers the user's stale runs.
   * 2. Keeps the postings in the user's feed; the others are skipped as
   *    `NOT_FOUND` (404 `JOB_NOT_FOUND` when none is).
   * 3. Eligibility: `expectFree` without the free match gives 409
   *    `FREE_MATCH_UNAVAILABLE`; a free match of more than 25 postings gives
   *    400 `MATCH_LIMIT_EXCEEDED` (409 `FREE_MATCH_UNAVAILABLE` with
   *    `expectFree`).
   * 4. Paid: 402 when the estimate exceeds the balance, before any insert.
   * 5. Under the billed-operation lock: 409 `MATCH_IN_PROGRESS` for an
   *    active run (`details.runId`) or a suggestion in flight, else the
   *    insert.
   * 6. Free: claims the free match. A lost claim deletes the run with
   *    `expectFree` (409 `FREE_MATCH_UNAVAILABLE`), else turns it into a
   *    paid run behind the balance pre-check (402 deletes it).
   */
  async start(userId: string, input: StartMatchRunInput): Promise<MatchRunDto> {
    await this.settlement.recoverExpired(userId);

    const requested = unique(input.postingIds);
    const states = await this.findStates(userId, requested);
    const stateById = new Map(states.map((state) => [state.posting_id, state]));
    const known = requested.filter((id) => stateById.has(id));
    if (known.length === 0) {
      throw jobNotFoundError();
    }
    const postings = known.map((id) => stateById.get(id) as PricedState);
    const notFound: SkippedPostingDto[] = requested
      .filter((id) => !stateById.has(id))
      .map((postingId) => ({ postingId, reason: 'NOT_FOUND' }));

    const [freeMatchUsed, profileSectionsFilled] = await Promise.all([
      this.userState.isFreeMatchUsed(userId),
      this.userState.countFilledSections(userId),
    ]);
    const freeEligible =
      !freeMatchUsed && profileSectionsFilled >= PROFILE_SECTIONS_REQUIRED;

    if (input.expectFree && !freeEligible) {
      throw freeMatchUnavailable(
        freeMatchUsed
          ? 'The free match has already been used.'
          : `Fill at least ${PROFILE_SECTIONS_REQUIRED} profile sections to unlock the free match.`,
      );
    }
    if (freeEligible && known.length > FREE_MATCH_JOB_LIMIT) {
      const message = `The free match scores at most ${FREE_MATCH_JOB_LIMIT} jobs.`;
      if (input.expectFree) {
        throw freeMatchUnavailable(message);
      }
      throw jobsHttpError(
        'MATCH_LIMIT_EXCEEDED',
        HttpStatus.BAD_REQUEST,
        message,
        { maxJobs: FREE_MATCH_JOB_LIMIT },
      );
    }
    if (!freeEligible) {
      await this.assertAffordable(userId, postings);
    }

    let run = await this.insertRun(userId, {
      auth0_user_id: userId,
      status: 'queued',
      posting_ids: known,
      total: known.length,
      skipped: notFound.map((skip) => ({ ...skip })),
      free: freeEligible,
    });

    // Any failure from here on deletes the run, which would otherwise stay
    // queued with no worker until recovery.
    try {
      if (run.free && !(await this.userState.claimFreeMatch(userId))) {
        // Claimed concurrently (another tab or instance) since the check.
        if (input.expectFree) {
          throw freeMatchUnavailable('The free match has already been used.');
        }
        // Paid from here on, before anything can recover the run as free.
        run = await this.prisma.jobMatchRun.update({
          where: { id: run.id },
          data: { free: false },
        });
        await this.assertAffordable(userId, postings);
      }
    } catch (error) {
      await this.deleteQueued(run.id);
      throw error;
    }

    const runId = run.id;
    this.scheduler.schedule(`Match run ${runId}`, () => this.worker.run(runId));
    return toMatchRunDto(run);
  }

  /** `GET match-runs/active`: the user's queued or running run, or null. */
  async getActive(userId: string): Promise<MatchRunDto | null> {
    await this.settlement.recoverExpired(userId);
    const run = await this.prisma.jobMatchRun.findFirst({
      where: {
        auth0_user_id: userId,
        status: { in: [...ACTIVE_RUN_STATUSES] },
      },
      orderBy: { created_at: 'desc' },
    });
    return run ? toMatchRunDto(run) : null;
  }

  /**
   * `GET match-runs/:runId`.
   *
   * @throws 404 `RUN_NOT_FOUND` for an unknown run or another user's
   */
  async get(userId: string, runId: string): Promise<MatchRunDto> {
    await this.settlement.recoverExpired(userId);
    const run = await this.prisma.jobMatchRun.findFirst({
      where: { id: runId, auth0_user_id: userId },
    });
    if (!run) {
      throw runNotFound();
    }
    return toMatchRunDto(run);
  }

  /**
   * Inserts the run under the billed-operation lock (critic fix V7). The
   * conflicting run is read before the insert, so the 409 carries its id;
   * a `P2002` (a run whose lease expired, not yet recovered, still holds
   * the one-active index) is handled outside the aborted transaction with
   * a fresh query.
   */
  private async insertRun(
    userId: string,
    data: Prisma.JobMatchRunUncheckedCreateInput,
  ): Promise<JobMatchRun> {
    try {
      return await this.userState.withBilledOperationLock(
        userId,
        async (tx) => {
          const now = new Date();
          const active = await this.userState.activeMatchRun(tx, userId, now);
          if (active) {
            throw matchInProgress(active.id);
          }
          const settings = await tx.jobsUserSettings.findUnique({
            where: { auth0_user_id: userId },
            select: { suggest_started_at: true },
          });
          if (this.userState.suggestionInFlight(settings, now)) {
            throw matchInProgress(null);
          }
          return tx.jobMatchRun.create({
            data: { ...data, lease_expires_at: leaseExpiry(now) },
          });
        },
      );
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
      const active = await this.prisma.jobMatchRun.findFirst({
        where: {
          auth0_user_id: userId,
          status: { in: [...ACTIVE_RUN_STATUSES] },
        },
        orderBy: { created_at: 'desc' },
        select: { id: true },
      });
      throw matchInProgress(active?.id ?? null);
    }
  }

  /** 402 when the estimated cost of scoring `postings` exceeds the balance. */
  private async assertAffordable(
    userId: string,
    postings: PricedState[],
  ): Promise<void> {
    await this.billing.assertSufficientBalance(
      userId,
      this.billing.estimateMatchCostCents(await this.jobsToPrice(postings)),
    );
  }

  /**
   * Postings as the estimate prices them, as they will be scored (with the
   * description the user pasted, when there is one): split by whether
   * their requirements are cached under that content hash (fresh and not
   * a keyword fallback, which the extractor treats as a miss).
   */
  private async jobsToPrice(states: PricedState[]): Promise<MatchJobsToPrice> {
    const toPrice: MatchJobsToPrice = {
      cached: [],
      uncached: [],
      unresolved: 0,
    };
    if (states.length === 0) {
      return toPrice;
    }
    const hashes = states.map((state) =>
      contentHashForUser(state.posting, state.custom_description),
    );
    const cache = await this.jobCache.getByHashes(hashes);
    states.forEach((state, index) => {
      const entry = cache.get(hashes[index]);
      const cached =
        !!entry && entry.requirements.modelUsed !== KEYWORD_FALLBACK_MODEL;
      (cached ? toPrice.cached : toPrice.uncached).push(
        listingForUser(state.posting, state.custom_description),
      );
    });
    return toPrice;
  }

  /** The user's state rows for `postingIds`, with their postings. */
  private findStates(userId: string, postingIds: string[]) {
    return this.prisma.userJobState.findMany({
      where: { auth0_user_id: userId, posting_id: { in: postingIds } },
      include: { posting: true },
    });
  }

  /** Deletes a run that never started (the start failed after the insert). */
  private async deleteQueued(runId: string): Promise<void> {
    await this.prisma.jobMatchRun.deleteMany({
      where: { id: runId, status: 'queued' },
    });
  }
}

/** A posting to price, with the description the user pasted for it. */
type PricedState = {
  posting: JobPosting;
  custom_description: string | null;
};

/** Distinct values, first occurrence kept. */
function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/** 409 `MATCH_IN_PROGRESS`, with `details.runId` when a run is active. */
function matchInProgress(runId: string | null): HttpException {
  return jobsHttpError(
    'MATCH_IN_PROGRESS',
    HttpStatus.CONFLICT,
    runId
      ? 'A match is already running for this account.'
      : 'A query suggestion is running for this account. Try again in a moment.',
    runId ? { runId } : undefined,
  );
}

/** 409 `FREE_MATCH_UNAVAILABLE`. */
function freeMatchUnavailable(message: string): HttpException {
  return jobsHttpError('FREE_MATCH_UNAVAILABLE', HttpStatus.CONFLICT, message);
}
