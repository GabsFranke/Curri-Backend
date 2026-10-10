import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { InsufficientFundsException } from '../../../billing/billing.service';
import type { PrismaService } from '../../../database/prisma.service';
import type { JobCacheService } from '../../shared/cache/job-cache.service';
import { KEYWORD_FALLBACK_MODEL } from '../../shared/cache/job-cache.service';
import { jobContentHash } from '../../shared/extraction/requirement-extractor.service';
import type { JobsBillingService } from '../jobs-billing.service';
import type { JobsUserStateService } from '../jobs-user-state.service';
import type { JobRunScheduler } from './job-run.scheduler';
import type { MatchRunSettlementService } from './match-run-settlement.service';
import type { MatchRunWorker } from './match-run.worker';
import { MatchRunsService } from './match-runs.service';
import { RUN_LEASE_MS } from './run-lease';

const USER = 'auth0|match-runs';
const ID = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const stateRow = (n: number, overrides: Record<string, unknown> = {}) => ({
  posting_id: ID(n),
  match_scored_at: null,
  custom_description: null,
  posting: {
    id: ID(n),
    source: 'fixture',
    external_id: `ext-${n}`,
    title: `Job ${n}`,
    company: 'Acme',
    description: 'x'.repeat(200),
    url: '',
    location: '',
    is_remote: false,
    employment_type: null,
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_min_usd: null,
    salary_max_usd: null,
    salary_period: null,
    posted_at: null,
    location_restrictions: [],
    timezone_restrictions: [],
    content_hash: `hash-${n}`,
  },
  ...overrides,
});

const runRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'run-new',
  auth0_user_id: USER,
  status: 'queued',
  origin: 'manual',
  lane: 'bulk',
  queue_seq: 1,
  search_run_id: null,
  estimated_cost_cents: null,
  selection: null,
  free: false,
  posting_ids: [ID(1)],
  total: 1,
  scored: 0,
  skipped: [],
  usage: [],
  cached_jobs: 0,
  cost_cents: null,
  prompt_tokens: 0,
  completion_tokens: 0,
  charged_at: null,
  charge_error: null,
  error: null,
  lease_expires_at: new Date(),
  started_at: null,
  finished_at: null,
  created_at: new Date('2026-10-08T10:00:00Z'),
  updated_at: new Date('2026-10-08T10:00:00Z'),
  ...overrides,
});

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });

/** The `code` and `details` of a thrown jobs error. */
async function failure(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HttpException);
  const http = error as HttpException;
  return {
    status: http.getStatus(),
    ...(http.getResponse() as {
      code?: string;
      details?: Record<string, unknown>;
    }),
  };
}

describe('MatchRunsService', () => {
  let prisma: {
    userJobState: { findMany: jest.Mock };
    jobMatchRun: Record<'findFirst' | 'update' | 'deleteMany', jest.Mock>;
  };
  let tx: {
    jobsUserSettings: { findUnique: jest.Mock };
    jobMatchRun: { create: jest.Mock };
  };
  let userState: Record<
    | 'isFreeMatchUsed'
    | 'countFilledSections'
    | 'claimFreeMatch'
    | 'withBilledOperationLock'
    | 'activeMatchRun'
    | 'suggestionInFlight',
    jest.Mock
  >;
  let billing: Record<
    'estimateMatchCostCents' | 'assertSufficientBalance' | 'getBalanceCents',
    jest.Mock
  >;
  let jobCache: { getByHashes: jest.Mock };
  let settlement: { recoverExpired: jest.Mock };
  let worker: { run: jest.Mock };
  let scheduler: { schedule: jest.Mock };
  let service: MatchRunsService;

  const eligibleForFree = () => {
    userState.isFreeMatchUsed.mockResolvedValue(false);
    userState.countFilledSections.mockResolvedValue(3);
  };

  beforeEach(() => {
    prisma = {
      userJobState: {
        findMany: jest.fn().mockResolvedValue([stateRow(1), stateRow(2)]),
      },
      jobMatchRun: {
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest
          .fn()
          .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve(runRow(data)),
          ),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    tx = {
      jobsUserSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      jobMatchRun: {
        create: jest
          .fn()
          .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve(runRow(data)),
          ),
      },
    };
    userState = {
      isFreeMatchUsed: jest.fn().mockResolvedValue(true),
      countFilledSections: jest.fn().mockResolvedValue(1),
      claimFreeMatch: jest.fn().mockResolvedValue(true),
      withBilledOperationLock: jest
        .fn()
        .mockImplementation((_user: string, fn: (t: unknown) => unknown) =>
          fn(tx),
        ),
      activeMatchRun: jest.fn().mockResolvedValue(null),
      suggestionInFlight: jest.fn().mockReturnValue(false),
    };
    billing = {
      estimateMatchCostCents: jest.fn().mockReturnValue(2.5),
      assertSufficientBalance: jest.fn().mockResolvedValue(undefined),
      getBalanceCents: jest.fn().mockResolvedValue(100),
    };
    jobCache = { getByHashes: jest.fn().mockResolvedValue(new Map()) };
    settlement = { recoverExpired: jest.fn().mockResolvedValue(undefined) };
    worker = { run: jest.fn().mockResolvedValue(undefined) };
    scheduler = { schedule: jest.fn() };
    service = new MatchRunsService(
      prisma as unknown as PrismaService,
      userState as unknown as JobsUserStateService,
      billing as unknown as JobsBillingService,
      jobCache as unknown as JobCacheService,
      settlement as unknown as MatchRunSettlementService,
      worker as unknown as MatchRunWorker,
      scheduler as unknown as JobRunScheduler,
    );
  });

  describe('start', () => {
    it('inserts a queued paid run with a lease under the lock and schedules its worker (202)', async () => {
      const before = Date.now();

      const dto = await service.start(USER, {
        postingIds: [ID(1), ID(2), ID(1), ID(9)],
      });

      expect(settlement.recoverExpired).toHaveBeenCalledWith(USER);
      expect(billing.assertSufficientBalance).toHaveBeenCalledWith(USER, 2.5);
      const { data } = tx.jobMatchRun.create.mock.calls[0][0] as {
        data: Record<string, unknown> & { lease_expires_at: Date };
      };
      expect(data).toMatchObject({
        auth0_user_id: USER,
        status: 'queued',
        posting_ids: [ID(1), ID(2)],
        total: 2,
        skipped: [{ postingId: ID(9), reason: 'NOT_FOUND' }],
        free: false,
      });
      expect(data.lease_expires_at.getTime()).toBeGreaterThanOrEqual(
        before + RUN_LEASE_MS,
      );
      expect(dto).toMatchObject({ status: 'queued', charge: null });
      expect(scheduler.schedule).toHaveBeenCalledTimes(1);
      await (scheduler.schedule.mock.calls[0][1] as () => Promise<void>)();
      expect(worker.run).toHaveBeenCalledWith('run-new');
    });

    it('returns 404 JOB_NOT_FOUND when no posting is in the feed', async () => {
      prisma.userJobState.findMany.mockResolvedValue([]);

      const error = await failure(service.start(USER, { postingIds: [ID(5)] }));

      expect(error).toMatchObject({ status: 404, code: 'JOB_NOT_FOUND' });
      expect(userState.withBilledOperationLock).not.toHaveBeenCalled();
    });

    it('returns 402 before inserting when a paid run is not affordable', async () => {
      billing.assertSufficientBalance.mockRejectedValue(
        new InsufficientFundsException(2.5, 0),
      );

      await expect(
        service.start(USER, { postingIds: [ID(1)] }),
      ).rejects.toBeInstanceOf(InsufficientFundsException);
      expect(userState.withBilledOperationLock).not.toHaveBeenCalled();
      expect(scheduler.schedule).not.toHaveBeenCalled();
    });

    it('refuses expectFree without the free match (409 FREE_MATCH_UNAVAILABLE), never paid', async () => {
      const error = await failure(
        service.start(USER, { postingIds: [ID(1)], expectFree: true }),
      );

      expect(error).toMatchObject({
        status: 409,
        code: 'FREE_MATCH_UNAVAILABLE',
      });
      expect(billing.assertSufficientBalance).not.toHaveBeenCalled();
      expect(userState.withBilledOperationLock).not.toHaveBeenCalled();
    });

    it('caps the free match at 25 postings', async () => {
      eligibleForFree();
      const many = Array.from({ length: 26 }, (_, i) => stateRow(i + 1));
      prisma.userJobState.findMany.mockResolvedValue(many);
      const postingIds = many.map((row) => row.posting_id);

      expect(await failure(service.start(USER, { postingIds }))).toMatchObject({
        status: 400,
        code: 'MATCH_LIMIT_EXCEEDED',
        details: { maxJobs: 25 },
      });
      expect(
        await failure(service.start(USER, { postingIds, expectFree: true })),
      ).toMatchObject({ status: 409, code: 'FREE_MATCH_UNAVAILABLE' });
      expect(userState.withBilledOperationLock).not.toHaveBeenCalled();
    });

    it('answers an active run with 409 MATCH_IN_PROGRESS and its id, read under the lock', async () => {
      userState.activeMatchRun.mockResolvedValue(runRow({ id: 'run-active' }));

      const error = await failure(service.start(USER, { postingIds: [ID(1)] }));

      expect(error).toMatchObject({
        status: 409,
        code: 'MATCH_IN_PROGRESS',
        details: { runId: 'run-active' },
      });
      expect(userState.activeMatchRun).toHaveBeenCalledWith(
        tx,
        USER,
        expect.any(Date),
      );
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
    });

    it('answers a billed suggestion in flight with 409 MATCH_IN_PROGRESS', async () => {
      const startedAt = new Date();
      tx.jobsUserSettings.findUnique.mockResolvedValue({
        suggest_started_at: startedAt,
      });
      userState.suggestionInFlight.mockReturnValue(true);

      const error = await failure(service.start(USER, { postingIds: [ID(1)] }));

      expect(error).toMatchObject({ status: 409, code: 'MATCH_IN_PROGRESS' });
      expect(error.details).toBeUndefined();
      expect(userState.suggestionInFlight).toHaveBeenCalledWith(
        { suggest_started_at: startedAt },
        expect.any(Date),
      );
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
    });

    it('maps a P2002 on the one-active index to 409 with the run id from a fresh read', async () => {
      userState.withBilledOperationLock.mockRejectedValue(uniqueViolation());
      prisma.jobMatchRun.findFirst.mockResolvedValue({ id: 'run-stale' });

      const error = await failure(service.start(USER, { postingIds: [ID(1)] }));

      expect(error).toMatchObject({
        status: 409,
        code: 'MATCH_IN_PROGRESS',
        details: { runId: 'run-stale' },
      });
      expect(prisma.jobMatchRun.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { auth0_user_id: USER, status: { in: ['queued', 'running'] } },
        }),
      );
    });

    it('claims the free match for an eligible user, with no balance check', async () => {
      eligibleForFree();

      const dto = await service.start(USER, {
        postingIds: [ID(1)],
        expectFree: true,
      });

      expect(dto.free).toBe(true);
      expect(userState.claimFreeMatch).toHaveBeenCalledWith(USER);
      expect(billing.assertSufficientBalance).not.toHaveBeenCalled();
      expect(scheduler.schedule).toHaveBeenCalledTimes(1);
    });

    it('deletes the run when expectFree loses the claim (409), never paid', async () => {
      eligibleForFree();
      userState.claimFreeMatch.mockResolvedValue(false);

      const error = await failure(
        service.start(USER, { postingIds: [ID(1)], expectFree: true }),
      );

      expect(error).toMatchObject({ code: 'FREE_MATCH_UNAVAILABLE' });
      expect(prisma.jobMatchRun.deleteMany).toHaveBeenCalledWith({
        where: { id: 'run-new', status: 'queued' },
      });
      expect(prisma.jobMatchRun.update).not.toHaveBeenCalled();
      expect(scheduler.schedule).not.toHaveBeenCalled();
    });

    it('turns a lost claim into a paid run behind the balance check', async () => {
      eligibleForFree();
      userState.claimFreeMatch.mockResolvedValue(false);

      const dto = await service.start(USER, { postingIds: [ID(1)] });

      expect(prisma.jobMatchRun.update).toHaveBeenCalledWith({
        where: { id: 'run-new' },
        data: { free: false },
      });
      expect(
        prisma.jobMatchRun.update.mock.invocationCallOrder[0],
      ).toBeLessThan(
        billing.assertSufficientBalance.mock.invocationCallOrder[0],
      );
      expect(dto.free).toBe(false);
      expect(scheduler.schedule).toHaveBeenCalledTimes(1);
    });

    it('deletes the run when the paid fallback is not affordable (402)', async () => {
      eligibleForFree();
      userState.claimFreeMatch.mockResolvedValue(false);
      billing.assertSufficientBalance.mockRejectedValue(
        new InsufficientFundsException(2.5, 0),
      );

      await expect(
        service.start(USER, { postingIds: [ID(1)] }),
      ).rejects.toBeInstanceOf(InsufficientFundsException);
      expect(prisma.jobMatchRun.deleteMany).toHaveBeenCalledWith({
        where: { id: 'run-new', status: 'queued' },
      });
      expect(scheduler.schedule).not.toHaveBeenCalled();
    });

    it('deletes the run and rethrows when the free claim fails with another error', async () => {
      eligibleForFree();
      const dbError = new Error('connection reset');
      userState.claimFreeMatch.mockRejectedValue(dbError);

      await expect(
        service.start(USER, { postingIds: [ID(1)], expectFree: true }),
      ).rejects.toBe(dbError);
      expect(prisma.jobMatchRun.deleteMany).toHaveBeenCalledWith({
        where: { id: 'run-new', status: 'queued' },
      });
      expect(scheduler.schedule).not.toHaveBeenCalled();
    });
  });

  describe('estimate', () => {
    it('prices uncached postings, ignoring keyword-fallback cache rows', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        stateRow(1, { match_scored_at: new Date() }),
        stateRow(2),
        stateRow(3),
      ]);
      jobCache.getByHashes.mockResolvedValue(
        new Map([
          ['hash-1', { requirements: { modelUsed: 'quality-model' } }],
          ['hash-2', { requirements: { modelUsed: KEYWORD_FALLBACK_MODEL } }],
        ]),
      );

      const estimate = await service.estimate(USER, [
        ID(1),
        ID(2),
        ID(3),
        ID(3),
      ]);

      expect(estimate).toEqual({
        totalJobs: 3,
        cachedJobs: 1,
        uncachedJobs: 2,
        alreadyScoredJobs: 1,
        free: false,
        freeMatchUsed: true,
        freeMatchEligible: false,
        profileSectionsFilled: 1,
        maxJobs: 50,
        estimatedCostCents: 2.5,
        balanceCents: 100,
        sufficientBalance: true,
      });
      const priced = billing.estimateMatchCostCents.mock.calls[0][0] as {
        cached: Array<{ id: string }>;
        uncached: Array<{ id: string }>;
        unresolved: number;
      };
      expect(priced.cached.map((job) => job.id)).toEqual(['ext-1']);
      expect(priced.uncached.map((job) => job.id)).toEqual(['ext-2', 'ext-3']);
      expect(priced.unresolved).toBe(0);
    });

    it('prices a posting with its pasted description, under that content hash', async () => {
      const pasted = 'The full description the user pasted. '.repeat(10);
      const pastedHash = jobContentHash({
        title: 'Job 1',
        company: 'Acme',
        description: pasted,
      });
      prisma.userJobState.findMany.mockResolvedValue([
        stateRow(1, { custom_description: pasted }),
        stateRow(2),
      ]);
      jobCache.getByHashes.mockResolvedValue(
        new Map([
          // Cached under the posting's own hash only: not for this user.
          ['hash-1', { requirements: { modelUsed: 'quality-model' } }],
          ['hash-2', { requirements: { modelUsed: 'quality-model' } }],
        ]),
      );

      const estimate = await service.estimate(USER, [ID(1), ID(2)]);

      expect(jobCache.getByHashes).toHaveBeenCalledWith([pastedHash, 'hash-2']);
      expect(estimate).toMatchObject({ cachedJobs: 1, uncachedJobs: 1 });
      const priced = billing.estimateMatchCostCents.mock.calls[0][0] as {
        uncached: Array<{ id: string; description: string }>;
      };
      expect(priced.uncached).toEqual([
        expect.objectContaining({ id: 'ext-1', description: pasted }),
      ]);
    });

    it('is free for an eligible user', async () => {
      eligibleForFree();
      billing.getBalanceCents.mockResolvedValue(0);

      const estimate = await service.estimate(USER, [ID(1)]);

      expect(estimate).toMatchObject({
        free: true,
        maxJobs: 25,
        estimatedCostCents: 0,
        sufficientBalance: true,
      });
      expect(billing.estimateMatchCostCents).not.toHaveBeenCalled();
    });

    it('returns 404 JOB_NOT_FOUND when no posting is in the feed', async () => {
      prisma.userJobState.findMany.mockResolvedValue([]);

      expect(await failure(service.estimate(USER, [ID(1)]))).toMatchObject({
        status: 404,
        code: 'JOB_NOT_FOUND',
      });
    });
  });

  describe('reads', () => {
    it('recovers before returning a run, scoped to the user', async () => {
      prisma.jobMatchRun.findFirst.mockResolvedValue(
        runRow({ id: 'run-1', status: 'running' }),
      );

      const dto = await service.get(USER, 'run-1');

      expect(settlement.recoverExpired).toHaveBeenCalledWith(USER);
      expect(
        settlement.recoverExpired.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.jobMatchRun.findFirst.mock.invocationCallOrder[0]);
      expect(prisma.jobMatchRun.findFirst).toHaveBeenCalledWith({
        where: { id: 'run-1', auth0_user_id: USER },
      });
      expect(dto).toMatchObject({ id: 'run-1', status: 'running' });
    });

    it('returns 404 RUN_NOT_FOUND for an unknown or foreign run', async () => {
      expect(await failure(service.get(USER, 'run-x'))).toMatchObject({
        status: 404,
        code: 'RUN_NOT_FOUND',
      });
    });

    it('reports the active run or null', async () => {
      await expect(service.getActive(USER)).resolves.toBeNull();
      expect(prisma.jobMatchRun.findFirst).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, status: { in: ['queued', 'running'] } },
        orderBy: { created_at: 'desc' },
      });
    });
  });
});
