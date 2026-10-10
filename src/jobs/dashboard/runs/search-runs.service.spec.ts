import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import { ProviderBudgetExceededError } from '../../shared/errors/job-errors';
import type { JobSearchService } from '../../shared/services/job-search.service';
import type { JobsUserStateService } from '../jobs-user-state.service';
import type { JobRunScheduler } from './job-run.scheduler';
import { RUN_LEASE_MS } from './run-lease';
import type { SearchRunWorker } from './search-run.worker';
import { SearchRunsService } from './search-runs.service';

const USER = 'auth0|search-runs';

const runRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'run-new',
  auth0_user_id: USER,
  status: 'queued',
  queries: ['react'],
  filters: {},
  locations: [],
  refresh: false,
  auto_free_match: false,
  free_match_outcome: null,
  auto_score: false,
  auto_score_limit_cents: null,
  auto_score_outcome: null,
  provider_calls: 0,
  postings_found: 0,
  new_postings: 0,
  failures: [],
  error: null,
  lease_expires_at: new Date(),
  started_at: null,
  finished_at: null,
  created_at: new Date('2026-10-08T10:00:00Z'),
  updated_at: new Date('2026-10-08T10:00:00Z'),
  ...overrides,
});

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

describe('SearchRunsService', () => {
  let prisma: {
    jobsUserSettings: { findUnique: jest.Mock };
    jobSearchRun: Record<
      'findFirst' | 'findMany' | 'create' | 'deleteMany' | 'updateMany',
      jest.Mock
    >;
    jobsFreeMatchClaim: { findUnique: jest.Mock };
    jobMatchRun: { findFirst: jest.Mock; findUnique: jest.Mock };
  };
  let userState: Record<'isFreeMatchUsed' | 'countFilledSections', jest.Mock>;
  let jobSearch: {
    countProviderMissesBySource: jest.Mock;
    reserveProviderCalls: jest.Mock;
  };
  let worker: { run: jest.Mock };
  let scheduler: { schedule: jest.Mock };
  let service: SearchRunsService;

  beforeEach(() => {
    prisma = {
      jobsUserSettings: {
        findUnique: jest.fn().mockResolvedValue({
          draft_queries: ['react developer', '  ', 'node'],
          draft_filters: { remote: true, salaryMin: 60000, bogus: 1 },
          draft_locations: ['AR', 'BR'],
          auto_score: false,
          auto_score_limit_cents: 100,
          score_settings_updated_at: null,
        }),
      },
      jobSearchRun: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest
          .fn()
          .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve(runRow(data)),
          ),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      jobsFreeMatchClaim: { findUnique: jest.fn().mockResolvedValue(null) },
      jobMatchRun: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };
    userState = {
      isFreeMatchUsed: jest.fn().mockResolvedValue(false),
      countFilledSections: jest.fn().mockResolvedValue(3),
    };
    jobSearch = {
      countProviderMissesBySource: jest
        .fn()
        .mockResolvedValue({ himalayas: 2, careerjet: 2 }),
      reserveProviderCalls: jest.fn(),
    };
    worker = { run: jest.fn().mockResolvedValue(undefined) };
    scheduler = { schedule: jest.fn() };
    service = new SearchRunsService(
      prisma as unknown as PrismaService,
      jobSearch as unknown as JobSearchService,
      worker as unknown as SearchRunWorker,
      scheduler as unknown as JobRunScheduler,
      userState as unknown as JobsUserStateService,
      { warn: jest.fn() } as unknown as LoggerService,
    );
  });

  describe('start', () => {
    const draft = (scoring: Record<string, unknown>) => ({
      draft_queries: ['react developer'],
      draft_filters: {},
      draft_locations: ['AR'],
      score_settings_updated_at: null,
      ...scoring,
    });

    it('snapshots auto-score and its limit, and starts the free match whenever it is available', async () => {
      prisma.jobsUserSettings.findUnique.mockResolvedValue(
        draft({ auto_score: true, auto_score_limit_cents: 250 }),
      );

      const dto = await service.start(USER, {});

      const { data } = prisma.jobSearchRun.create.mock.calls[0][0] as {
        data: Record<string, unknown>;
      };
      expect(data).toMatchObject({
        auto_score: true,
        auto_score_limit_cents: 250,
        auto_free_match: true,
      });
      expect(dto.autoScore).toMatchObject({
        status: 'requested',
        limitCents: 250,
      });
      expect(dto.freeMatch).toMatchObject({ status: 'requested' });
    });

    it.each([
      ['used', true, 3],
      ['out of reach', false, 2],
    ])(
      'leaves the free match alone when it is %s',
      async (_label, used, sections) => {
        userState.isFreeMatchUsed.mockResolvedValue(used);
        userState.countFilledSections.mockResolvedValue(sections);
        prisma.jobsUserSettings.findUnique.mockResolvedValue(
          draft({ auto_score: true, auto_score_limit_cents: 100 }),
        );

        await service.start(USER, {});

        expect(prisma.jobSearchRun.create.mock.calls[0][0].data).toMatchObject({
          auto_score: true,
          auto_free_match: false,
        });
      },
    );

    it('snapshots auto-score off with no limit, never checking the free match', async () => {
      prisma.jobsUserSettings.findUnique.mockResolvedValue(
        draft({ auto_score: false, auto_score_limit_cents: 300 }),
      );

      const dto = await service.start(USER, {});

      expect(prisma.jobSearchRun.create.mock.calls[0][0].data).toMatchObject({
        auto_score: false,
        auto_score_limit_cents: null,
        auto_free_match: false,
      });
      expect(userState.isFreeMatchUsed).not.toHaveBeenCalled();
      expect(dto.autoScore).toBeNull();
    });

    it('snapshots the draft, reserves the provider misses and schedules the worker (202)', async () => {
      const before = Date.now();

      const client = { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (test)' };
      const dto = await service.start(
        USER,
        { refresh: true, autoFreeMatch: true },
        client,
      );

      const { data } = prisma.jobSearchRun.create.mock.calls[0][0] as {
        data: Record<string, unknown> & { lease_expires_at: Date };
      };
      expect(data).toMatchObject({
        auth0_user_id: USER,
        status: 'queued',
        queries: ['react developer', 'node'],
        filters: { remote: true, salaryMin: 60000 },
        locations: ['AR', 'BR'],
        refresh: true,
        auto_free_match: true,
      });
      expect(data.lease_expires_at.getTime()).toBeGreaterThanOrEqual(
        before + RUN_LEASE_MS,
      );
      expect(jobSearch.countProviderMissesBySource).toHaveBeenCalledWith(
        ['react developer', 'node'],
        { remote: true, salaryMin: 60000 },
        true,
        ['AR', 'BR'],
        { hasClient: true },
      );
      expect(jobSearch.reserveProviderCalls).toHaveBeenCalledWith(USER, {
        himalayas: 2,
        careerjet: 2,
      });
      expect(dto).toMatchObject({
        status: 'queued',
        locations: ['AR', 'BR'],
        freeMatch: { status: 'requested' },
      });
      // The client is never stored with the run.
      expect(JSON.stringify(data)).not.toContain('203.0.113.7');
      await (scheduler.schedule.mock.calls[0][1] as () => Promise<void>)();
      expect(worker.run).toHaveBeenCalledWith('run-new', client);
    });

    it.each([
      ['no draft row', null],
      ['an empty draft', { draft_queries: [' '], draft_filters: {} }],
    ])('returns 400 DRAFT_EMPTY for %s', async (_label, settings) => {
      prisma.jobsUserSettings.findUnique.mockResolvedValue(settings);

      expect(await failure(service.start(USER, {}))).toMatchObject({
        status: 400,
        code: 'DRAFT_EMPTY',
      });
      expect(prisma.jobSearchRun.create).not.toHaveBeenCalled();
    });

    it.each([
      ['no Location', []],
      ['only invalid codes', ['ZZ', 'Argentina']],
      ['a malformed column', { AR: true }],
    ])(
      'returns 400 LOCATION_REQUIRED for a draft with %s',
      async (_label, draftLocations) => {
        prisma.jobsUserSettings.findUnique.mockResolvedValue({
          draft_queries: ['react developer'],
          draft_filters: {},
          draft_locations: draftLocations,
        });

        expect(await failure(service.start(USER, {}))).toMatchObject({
          status: 400,
          code: 'LOCATION_REQUIRED',
          message: 'Add a location to search.',
        });
        expect(prisma.jobSearchRun.create).not.toHaveBeenCalled();
        expect(jobSearch.reserveProviderCalls).not.toHaveBeenCalled();
      },
    );

    it('checks the queries before the Location', async () => {
      prisma.jobsUserSettings.findUnique.mockResolvedValue({
        draft_queries: [],
        draft_filters: {},
        draft_locations: [],
      });

      expect(await failure(service.start(USER, {}))).toMatchObject({
        code: 'DRAFT_EMPTY',
      });
    });

    it('answers an active run with 409 SEARCH_IN_PROGRESS and its id', async () => {
      prisma.jobSearchRun.findFirst.mockResolvedValue({ id: 'run-active' });

      expect(await failure(service.start(USER, {}))).toMatchObject({
        status: 409,
        code: 'SEARCH_IN_PROGRESS',
        details: { runId: 'run-active' },
      });
      expect(prisma.jobSearchRun.create).not.toHaveBeenCalled();
    });

    it('maps a P2002 from a concurrent insert to 409 with the winner id', async () => {
      prisma.jobSearchRun.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      prisma.jobSearchRun.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'run-winner' });

      expect(await failure(service.start(USER, {}))).toMatchObject({
        status: 409,
        code: 'SEARCH_IN_PROGRESS',
        details: { runId: 'run-winner' },
      });
    });

    it('deletes the run and returns 429 when the provider budget is spent', async () => {
      jobSearch.reserveProviderCalls.mockImplementation(() => {
        throw new ProviderBudgetExceededError(120);
      });

      expect(await failure(service.start(USER, {}))).toMatchObject({
        status: 429,
        code: 'PROVIDER_BUDGET_EXCEEDED',
        details: { retryAfterSeconds: 120 },
      });
      expect(prisma.jobSearchRun.deleteMany).toHaveBeenCalledWith({
        where: { id: 'run-new', status: 'queued' },
      });
      expect(scheduler.schedule).not.toHaveBeenCalled();
    });
  });

  describe('reads and recovery', () => {
    const now = new Date('2026-10-08T10:00:00Z');

    it('fails lapsed runs as INTERRUPTED and closes a pending free match', async () => {
      prisma.jobSearchRun.findMany.mockResolvedValue([
        { id: 'auto', auto_free_match: true, free_match_outcome: null },
        {
          id: 'done-chain',
          auto_free_match: true,
          free_match_outcome: { status: 'started' },
        },
        { id: 'plain', auto_free_match: false, free_match_outcome: null },
      ]);

      await service.recoverExpired(USER, now);

      const lapsed = {
        status: { in: ['queued', 'running'] },
        OR: [{ lease_expires_at: null }, { lease_expires_at: { lt: now } }],
      };
      expect(prisma.jobSearchRun.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, ...lapsed },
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
      const interrupted = {
        status: 'failed',
        error: 'INTERRUPTED',
        finished_at: now,
        lease_expires_at: null,
      };
      expect(prisma.jobSearchRun.updateMany.mock.calls).toEqual([
        [
          {
            where: {
              id: 'auto',
              ...lapsed,
              free_match_outcome: { equals: Prisma.DbNull },
            },
            data: {
              ...interrupted,
              free_match_outcome: {
                status: 'no_results',
                matchRunId: null,
                postingIds: [],
                reason: null,
              },
            },
          },
        ],
        [{ where: { id: 'done-chain', ...lapsed }, data: interrupted }],
        [{ where: { id: 'plain', ...lapsed }, data: interrupted }],
      ]);
      expect(prisma.jobsFreeMatchClaim.findUnique).toHaveBeenCalledTimes(1);
      expect(prisma.jobsFreeMatchClaim.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        select: { auth0_user_id: true },
      });
    });

    it('never reports a claimed free match as still available after recovery', async () => {
      prisma.jobSearchRun.findMany.mockResolvedValue([
        { id: 'auto', auto_free_match: true, free_match_outcome: null },
      ]);
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue({
        auth0_user_id: USER,
      });

      await service.recoverExpired(USER, now);

      expect(prisma.jobSearchRun.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: 'auto' }) as unknown,
        data: expect.objectContaining({
          error: 'INTERRUPTED',
          free_match_outcome: {
            status: 'unavailable',
            matchRunId: null,
            postingIds: [],
            reason: null,
          },
        }) as unknown,
      });
    });

    it('keeps an outcome stored since its read with a status-only compare-and-set', async () => {
      prisma.jobSearchRun.findMany.mockResolvedValue([
        { id: 'auto', auto_free_match: true, free_match_outcome: null },
      ]);
      // The worker stored `started` after the read: the guarded update misses.
      prisma.jobSearchRun.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 });

      await service.recoverExpired(USER, now);

      const lapsed = {
        status: { in: ['queued', 'running'] },
        OR: [{ lease_expires_at: null }, { lease_expires_at: { lt: now } }],
      };
      const calls = prisma.jobSearchRun.updateMany.mock.calls as Array<
        [{ where: Record<string, unknown>; data: Record<string, unknown> }]
      >;
      expect(calls).toHaveLength(3);
      expect(calls[0][0].where).toEqual({
        id: 'auto',
        ...lapsed,
        free_match_outcome: { equals: Prisma.DbNull },
      });
      expect(calls[1][0]).toEqual({
        where: { id: 'auto', ...lapsed },
        data: {
          status: 'failed',
          error: 'INTERRUPTED',
          finished_at: now,
          lease_expires_at: null,
        },
      });
      // Only where none is stored: the worker's outcome stays.
      expect(calls[2][0].where).toEqual({
        id: 'auto',
        free_match_outcome: { equals: Prisma.DbNull },
      });
    });

    it('records the auto-score run a lapsed run queued, or not_started, with its free match in one update', async () => {
      prisma.jobSearchRun.findMany.mockResolvedValue([
        {
          id: 'queued-auto',
          filters: { remote: true, matchTiers: ['strong'] },
          auto_free_match: true,
          free_match_outcome: null,
          auto_score: true,
          auto_score_limit_cents: 150,
          auto_score_outcome: null,
        },
        {
          id: 'never',
          filters: { remote: true },
          auto_free_match: false,
          free_match_outcome: null,
          auto_score: true,
          auto_score_limit_cents: 150,
          auto_score_outcome: null,
        },
      ]);
      prisma.jobMatchRun.findFirst
        .mockResolvedValueOnce({
          id: 'match-9',
          total: 40,
          estimated_cost_cents: new Prisma.Decimal('61.5'),
        })
        .mockResolvedValueOnce(null);

      await service.recoverExpired(USER, now);

      const calls = prisma.jobSearchRun.updateMany.mock.calls as Array<
        [{ where: Record<string, unknown>; data: Record<string, unknown> }]
      >;
      expect(calls[0][0].where).toMatchObject({
        id: 'queued-auto',
        free_match_outcome: { equals: Prisma.DbNull },
        auto_score_outcome: { equals: Prisma.DbNull },
      });
      expect(calls[0][0].data).toMatchObject({
        status: 'failed',
        free_match_outcome: { status: 'no_results' },
        auto_score_outcome: {
          status: 'queued',
          matchRunId: 'match-9',
          queued: 40,
          estimatedCostCents: 61.5,
          limitCents: 150,
        },
      });
      expect(prisma.jobMatchRun.findFirst).toHaveBeenCalledWith({
        where: { search_run_id: 'queued-auto', free: false },
        select: { id: true, total: true, estimated_cost_cents: true },
      });
      expect(calls[1][0].data).toMatchObject({
        auto_score_outcome: {
          status: 'not_started',
          matchRunId: null,
          remainingSelection: {
            kind: 'top',
            n: 200,
            filters: { remote: true },
            view: 'all',
          },
        },
      });
      expect(calls[1][0].data).not.toHaveProperty('free_match_outcome');
    });

    it('fills each missing outcome where none is stored after a status-only compare-and-set', async () => {
      prisma.jobSearchRun.findMany.mockResolvedValue([
        {
          id: 'raced',
          filters: {},
          auto_free_match: true,
          free_match_outcome: null,
          auto_score: true,
          auto_score_limit_cents: 100,
          auto_score_outcome: null,
        },
      ]);
      prisma.jobSearchRun.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValue({ count: 1 });

      await service.recoverExpired(USER, now);

      const calls = prisma.jobSearchRun.updateMany.mock.calls as Array<
        [{ where: Record<string, unknown>; data: Record<string, unknown> }]
      >;
      expect(calls.slice(1).map(([args]) => args)).toEqual([
        {
          where: {
            id: 'raced',
            status: { in: ['queued', 'running'] },
            OR: [{ lease_expires_at: null }, { lease_expires_at: { lt: now } }],
          },
          data: {
            status: 'failed',
            error: 'INTERRUPTED',
            finished_at: now,
            lease_expires_at: null,
          },
        },
        {
          where: { id: 'raced', free_match_outcome: { equals: Prisma.DbNull } },
          data: { free_match_outcome: expect.objectContaining({}) },
        },
        {
          where: { id: 'raced', auto_score_outcome: { equals: Prisma.DbNull } },
          data: {
            auto_score_outcome: expect.objectContaining({
              status: 'not_started',
            }),
          },
        },
      ]);
    });

    it('reads the auto-score run of a run with its outcome', async () => {
      prisma.jobSearchRun.findFirst.mockResolvedValue(
        runRow({
          auto_score: true,
          auto_score_limit_cents: 100,
          auto_score_outcome: { status: 'queued', matchRunId: 'match-3' },
        }),
      );
      prisma.jobMatchRun.findUnique.mockResolvedValue({
        status: 'running',
        scored: 4,
        skipped: [],
        cost_cents: null,
        charged_at: null,
      });

      const dto = await service.getLatest(USER);

      expect(prisma.jobMatchRun.findUnique).toHaveBeenCalledWith({
        where: { id: 'match-3' },
        select: {
          status: true,
          scored: true,
          skipped: true,
          cost_cents: true,
          charged_at: true,
        },
      });
      expect(dto?.autoScore).toMatchObject({
        status: 'queued',
        matchRunId: 'match-3',
        run: { status: 'running', scored: 4, skipped: 0, costCents: null },
      });
    });

    it('returns the newest run after recovery, or null', async () => {
      await expect(service.getLatest(USER)).resolves.toBeNull();
      prisma.jobSearchRun.findFirst.mockResolvedValue(runRow({ id: 'run-1' }));
      await expect(service.getLatest(USER)).resolves.toMatchObject({
        id: 'run-1',
      });
      expect(prisma.jobSearchRun.findFirst).toHaveBeenLastCalledWith({
        where: { auth0_user_id: USER },
        orderBy: { created_at: 'desc' },
      });
      expect(prisma.jobSearchRun.findMany).toHaveBeenCalledTimes(2);
    });

    it('returns 404 RUN_NOT_FOUND for an unknown or foreign run', async () => {
      expect(await failure(service.get(USER, 'run-x'))).toMatchObject({
        status: 404,
        code: 'RUN_NOT_FOUND',
      });
      expect(prisma.jobSearchRun.findFirst).toHaveBeenCalledWith({
        where: { id: 'run-x', auth0_user_id: USER },
      });
    });
  });
});
