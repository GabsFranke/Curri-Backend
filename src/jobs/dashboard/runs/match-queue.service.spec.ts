import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { InsufficientFundsException } from '../../../billing/billing.service';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import type { JobsBillingService } from '../jobs-billing.service';
import type { JobsUserStateService } from '../jobs-user-state.service';
import type { JobRunScheduler } from './job-run.scheduler';
import type { MatchPricingService } from './match-pricing.service';
import {
  type EnqueueInput,
  MatchQueueService,
  queuePosition,
} from './match-queue.service';
import type { MatchRunSettlementService } from './match-run-settlement.service';
import type { MatchRunWorker } from './match-run.worker';
import type { SelectedState } from './score-selection.resolver';

const USER = 'auth0|queue';
const HOUR = 60 * 60 * 1000;

const state = (id: string) =>
  ({
    posting_id: id,
    custom_description: null,
    match_scored_at: null,
    posting: { id },
  }) as unknown as SelectedState;

const active = (overrides: Record<string, unknown>) => ({
  id: 'run-a',
  status: 'queued',
  origin: 'manual',
  lane: 'bulk',
  free: false,
  posting_ids: [] as string[],
  skipped: [],
  estimated_cost_cents: new Prisma.Decimal(1),
  total: 0,
  queue_seq: 1,
  search_run_id: null,
  started_at: null,
  created_at: new Date(),
  ...overrides,
});

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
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

describe('MatchQueueService', () => {
  let tx: {
    jobMatchRun: Record<
      'create' | 'updateMany' | 'findUniqueOrThrow',
      jest.Mock
    >;
    $queryRaw: jest.Mock;
  };
  let prisma: {
    userJobState: { findUnique: jest.Mock };
    jobMatchRun: Record<
      | 'findFirst'
      | 'findMany'
      | 'updateMany'
      | 'findUnique'
      | 'findUniqueOrThrow',
      jest.Mock
    >;
  };
  let runs: Array<ReturnType<typeof active>>;
  let lockDone: boolean;
  let userState: Record<
    'withBilledOperationLock' | 'activeRuns' | 'claimFreeMatchTx',
    jest.Mock
  >;
  let billing: Record<'estimateRunCostCents' | 'getBalanceCents', jest.Mock>;
  let pricing: { price: jest.Mock };
  let settlement: Record<'settleEnded' | 'recoverExpired', jest.Mock>;
  let worker: { execute: jest.Mock };
  let scheduler: { schedule: jest.Mock };
  let queue: MatchQueueService;

  const input = (overrides: Partial<EnqueueInput> = {}): EnqueueInput => ({
    origin: 'manual',
    states: [state('a'), state('b'), state('c')],
    notFound: [],
    queuedIds: [],
    alreadyQueued: 0,
    selection: { kind: 'ids', postingIds: ['a', 'b', 'c'] },
    freeEligible: false,
    ...overrides,
  });

  beforeEach(() => {
    runs = [];
    lockDone = false;
    tx = {
      jobMatchRun: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ id: 'run-new', queue_seq: 99, ...data }),
        ),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve({
            ...(runs.find((run) => run.id === where.id) ?? { id: where.id }),
          }),
        ),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ remaining: 1 }]),
    };
    prisma = {
      userJobState: {
        findUnique: jest.fn().mockResolvedValue(state('p')),
      },
      jobMatchRun: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue({ status: 'running' }),
        findUniqueOrThrow: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve({ id: where.id, lane: 'bulk' }),
        ),
      },
    };
    userState = {
      withBilledOperationLock: jest.fn(
        async (_user: string, fn: (t: unknown) => Promise<unknown>) => {
          const result = await fn(tx);
          lockDone = true;
          return result;
        },
      ),
      activeRuns: jest.fn(() => Promise.resolve(runs)),
      claimFreeMatchTx: jest.fn().mockResolvedValue(true),
    };
    billing = {
      estimateRunCostCents: jest.fn((jobs: unknown[]) => jobs.length * 1.5),
      getBalanceCents: jest.fn().mockResolvedValue(100),
    };
    pricing = {
      price: jest.fn((states: SelectedState[]) =>
        Promise.resolve(
          states.map((s) => ({
            postingId: s.posting_id,
            listing: {},
            cached: false,
          })),
        ),
      ),
    };
    settlement = {
      settleEnded: jest.fn().mockResolvedValue(undefined),
      recoverExpired: jest.fn().mockResolvedValue(undefined),
    };
    worker = { execute: jest.fn().mockResolvedValue(undefined) };
    scheduler = {
      schedule: jest.fn(() => {
        // A pump is only ever scheduled after the lock committed.
        expect(
          lockDone || userState.withBilledOperationLock.mock.calls.length === 0,
        ).toBe(true);
      }),
    };
    queue = new MatchQueueService(
      prisma as unknown as PrismaService,
      userState as unknown as JobsUserStateService,
      billing as unknown as JobsBillingService,
      pricing as unknown as MatchPricingService,
      settlement as unknown as MatchRunSettlementService,
      worker as unknown as MatchRunWorker,
      scheduler as unknown as JobRunScheduler,
      {
        log: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as unknown as LoggerService,
    );
  });

  describe('enqueue', () => {
    it('inserts a queued paid bulk run without a lease, with its reservation, then schedules the pump', async () => {
      runs = [
        active({ id: 'older', posting_ids: ['x'], queue_seq: 3 }),
        active({ id: 'card', lane: 'single', posting_ids: ['y'] }),
      ];

      const queued = await queue.enqueue(
        USER,
        input({ notFound: ['gone'], searchRunId: 'search-1' }),
      );

      expect(tx.jobMatchRun.create).toHaveBeenCalledWith({
        data: {
          auth0_user_id: USER,
          status: 'queued',
          origin: 'manual',
          lane: 'bulk',
          posting_ids: ['a', 'b', 'c'],
          total: 3,
          skipped: [{ postingId: 'gone', reason: 'NOT_FOUND' }],
          free: false,
          estimated_cost_cents: 4.5,
          selection: { kind: 'ids', postingIds: ['a', 'b', 'c'] },
          search_run_id: 'search-1',
          lease_expires_at: null,
        },
      });
      expect(queued.queuePosition).toBe(2);
      expect(scheduler.schedule).toHaveBeenCalledTimes(1);
      expect(userState.claimFreeMatchTx).not.toHaveBeenCalled();
    });

    it('leaves postings pending in other runs out, a running run keeping only what it has not skipped', async () => {
      runs = [
        active({ id: 'queued', posting_ids: ['a'] }),
        active({
          id: 'running',
          status: 'running',
          posting_ids: ['b', 'c'],
          skipped: [{ postingId: 'c', reason: 'EXTRACTION_FAILED' }],
        }),
      ];

      await queue.enqueue(USER, input());

      expect(tx.jobMatchRun.create.mock.calls[0][0].data).toMatchObject({
        posting_ids: ['c'],
        total: 1,
        estimated_cost_cents: 1.5,
      });
    });

    it('answers 409 NOTHING_TO_SCORE with the run id when one run holds every posting', async () => {
      runs = [active({ id: 'holder', posting_ids: ['a', 'b', 'c', 'z'] })];

      expect(
        await failure(
          queue.enqueue(USER, input({ queuedIds: ['z'], alreadyQueued: 1 })),
        ),
      ).toMatchObject({
        status: 409,
        code: 'NOTHING_TO_SCORE',
        details: { alreadyQueued: 4, runId: 'holder' },
      });
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
      expect(scheduler.schedule).not.toHaveBeenCalled();
    });

    it('answers NOTHING_TO_SCORE without a run id when several runs hold them, or nothing was selected', async () => {
      runs = [
        active({ id: 'one', posting_ids: ['a'] }),
        active({ id: 'two', posting_ids: ['b', 'c'] }),
      ];
      expect((await failure(queue.enqueue(USER, input()))).details).toEqual({
        alreadyQueued: 3,
      });

      runs = [];
      expect(
        (
          await failure(
            queue.enqueue(USER, input({ states: [], alreadyQueued: 2 })),
          )
        ).details,
      ).toEqual({ alreadyQueued: 2 });
    });

    it.each([
      [
        '20 active runs',
        () => Array.from({ length: 20 }, (_, i) => active({ id: `r${i}` })),
        3,
      ],
      [
        '500 pending postings',
        () => [
          active({
            posting_ids: Array.from({ length: 498 }, (_, i) => `p${i}`),
          }),
        ],
        3,
      ],
    ])('answers 409 MATCH_QUEUE_FULL at %s', async (_label, make, jobs) => {
      runs = make();

      expect(
        await failure(
          queue.enqueue(
            USER,
            input({
              states: Array.from({ length: jobs }, (_, i) => state(`n${i}`)),
            }),
          ),
        ),
      ).toMatchObject({
        status: 409,
        code: 'MATCH_QUEUE_FULL',
        details: { maxRuns: 20, maxJobs: 500 },
      });
    });

    it('claims the free match in the same transaction and reserves nothing', async () => {
      const queued = await queue.enqueue(USER, input({ freeEligible: true }));

      expect(userState.claimFreeMatchTx).toHaveBeenCalledWith(tx, USER);
      expect(tx.jobMatchRun.create.mock.calls[0][0].data).toMatchObject({
        free: true,
        estimated_cost_cents: null,
      });
      expect(billing.getBalanceCents).not.toHaveBeenCalled();
      expect(queued.run.free).toBe(true);
    });

    it('caps the free match at 25: 400 MATCH_LIMIT_EXCEEDED, or 409 FREE_MATCH_UNAVAILABLE with expectFree', async () => {
      const states = Array.from({ length: 26 }, (_, i) => state(`f${i}`));

      expect(
        await failure(
          queue.enqueue(USER, input({ states, freeEligible: true })),
        ),
      ).toMatchObject({
        status: 400,
        code: 'MATCH_LIMIT_EXCEEDED',
        details: { maxJobs: 25 },
      });
      expect(
        await failure(
          queue.enqueue(
            USER,
            input({ states, freeEligible: true, expectFree: true }),
          ),
        ),
      ).toMatchObject({ status: 409, code: 'FREE_MATCH_UNAVAILABLE' });
      expect(userState.claimFreeMatchTx).not.toHaveBeenCalled();
    });

    it('a lost claim is 409 FREE_MATCH_UNAVAILABLE with expectFree, never a paid run', async () => {
      userState.claimFreeMatchTx.mockResolvedValue(false);

      expect(
        await failure(
          queue.enqueue(USER, input({ freeEligible: true, expectFree: true })),
        ),
      ).toMatchObject({ code: 'FREE_MATCH_UNAVAILABLE' });
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
    });

    it('a lost claim without expectFree is priced as a paid run', async () => {
      userState.claimFreeMatchTx.mockResolvedValue(false);

      await queue.enqueue(USER, input({ freeEligible: true }));

      expect(tx.jobMatchRun.create.mock.calls[0][0].data).toMatchObject({
        free: false,
        estimated_cost_cents: 4.5,
      });
    });

    it('answers 409 ESTIMATE_CHANGED when the estimate rose above maxCostCents', async () => {
      expect(
        await failure(queue.enqueue(USER, input({ maxCostCents: 4.4999 }))),
      ).toMatchObject({
        status: 409,
        code: 'ESTIMATE_CHANGED',
        details: { estimatedCostCents: 4.5 },
      });
      await queue.enqueue(USER, input({ maxCostCents: 4.5 }));
      expect(tx.jobMatchRun.create).toHaveBeenCalledTimes(1);
    });

    it('answers 402 when the estimate is above the balance minus the reservations', async () => {
      billing.getBalanceCents.mockResolvedValue(10);
      runs = [
        active({
          estimated_cost_cents: new Prisma.Decimal(4),
          posting_ids: ['x'],
        }),
        active({
          status: 'running',
          estimated_cost_cents: new Prisma.Decimal(2),
          lane: 'single',
          posting_ids: ['y'],
        }),
        active({ free: true, estimated_cost_cents: null, posting_ids: ['z'] }),
      ];

      const error = await queue.enqueue(USER, input()).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(InsufficientFundsException);
      expect((error as HttpException).getResponse()).toMatchObject({
        details: { requiredCents: 4.5, availableCents: 4 },
      });
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
    });
  });

  describe('scoreCard', () => {
    it('answers 404 JOB_NOT_FOUND for a posting not in the feed', async () => {
      prisma.userJobState.findUnique.mockResolvedValue(null);

      expect(await failure(queue.scoreCard(USER, 'p'))).toMatchObject({
        status: 404,
        code: 'JOB_NOT_FOUND',
      });
    });

    it.each([
      ['a running run', { status: 'running' }, 'scoring'],
      ['a queued single-lane run', { lane: 'single' }, 'queued'],
      [
        'a queued free run',
        { free: true, estimated_cost_cents: null },
        'queued',
      ],
    ])(
      'reports the posting in %s and creates nothing',
      async (_label, overrides, scoring) => {
        runs = [active({ id: 'holder', posting_ids: ['p'], ...overrides })];

        const card = await queue.scoreCard(USER, 'p');

        expect(card).toMatchObject({ scoring, run: { id: 'holder' } });
        expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
        expect(tx.$queryRaw).not.toHaveBeenCalled();
        expect(billing.getBalanceCents).not.toHaveBeenCalled();
      },
    );

    it('inserts a new single-lane card run, paid, never free', async () => {
      runs = [
        active({ lane: 'single', status: 'running', posting_ids: ['x'] }),
      ];

      const card = await queue.scoreCard(USER, 'p');

      expect(tx.jobMatchRun.create).toHaveBeenCalledWith({
        data: {
          auth0_user_id: USER,
          status: 'queued',
          origin: 'card',
          lane: 'single',
          posting_ids: ['p'],
          total: 1,
          free: false,
          estimated_cost_cents: 1.5,
          selection: { kind: 'card' },
          lease_expires_at: null,
        },
      });
      expect(card).toMatchObject({ scoring: 'queued', queuePosition: 1 });
      expect(scheduler.schedule).toHaveBeenCalledTimes(1);
    });

    it('appends to the newest queued single-lane run with room', async () => {
      runs = [
        active({ id: 'full', lane: 'single', total: 10, queue_seq: 1 }),
        active({ id: 'roomy', lane: 'single', total: 4, queue_seq: 2 }),
      ];

      const card = await queue.scoreCard(USER, 'p');

      expect(tx.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'roomy', status: 'queued', total: { lt: 10 } },
        data: {
          posting_ids: { push: 'p' },
          total: { increment: 1 },
          estimated_cost_cents: { increment: 1.5 },
        },
      });
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
      expect(card).toMatchObject({
        scoring: 'queued',
        run: { id: 'roomy' },
        queuePosition: 2,
      });
    });

    it('inserts a new run when the run it would join was claimed meanwhile', async () => {
      runs = [active({ id: 'roomy', lane: 'single', total: 4 })];
      tx.jobMatchRun.updateMany.mockResolvedValueOnce({ count: 0 });

      await queue.scoreCard(USER, 'p');

      expect(tx.jobMatchRun.create).toHaveBeenCalledTimes(1);
    });

    it('moves a posting out of a queued paid bulk run, cancelling the run it empties after commit', async () => {
      runs = [active({ id: 'bulk', posting_ids: ['p'] })];
      tx.$queryRaw.mockResolvedValue([{ remaining: 0 }]);

      const card = await queue.scoreCard(USER, 'p');

      const [sql, ...params] = tx.$queryRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(sql.join('?')).toContain('array_remove(posting_ids, ?)');
      expect(sql.join('?')).toContain("status = 'queued'");
      expect(params).toEqual(['p', 'bulk', 'p']);
      expect(tx.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'bulk', status: 'queued' },
        data: expect.objectContaining({
          status: 'cancelled',
          error: 'CANCELLED',
        }),
      });
      expect(settlement.settleEnded).toHaveBeenCalledWith({
        id: 'bulk',
        free: false,
      });
      expect(card.scoring).toBe('queued');
      expect(tx.jobMatchRun.create).toHaveBeenCalledTimes(1);
    });

    it('reports scoring in the bulk run when it was claimed before the move', async () => {
      runs = [active({ id: 'bulk', posting_ids: ['p', 'q'] })];
      tx.$queryRaw.mockResolvedValue([]);

      const card = await queue.scoreCard(USER, 'p');

      expect(card).toMatchObject({ scoring: 'scoring', run: { id: 'bulk' } });
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
      expect(scheduler.schedule).not.toHaveBeenCalled();
    });

    it('answers 402 and 409 MATCH_QUEUE_FULL before any write', async () => {
      billing.getBalanceCents.mockResolvedValue(1);
      runs = [active({ id: 'bulk', posting_ids: ['p'] })];
      await expect(queue.scoreCard(USER, 'p')).rejects.toBeInstanceOf(
        InsufficientFundsException,
      );

      billing.getBalanceCents.mockResolvedValue(100);
      runs = Array.from({ length: 20 }, (_, i) => active({ id: `r${i}` }));
      expect(await failure(queue.scoreCard(USER, 'p'))).toMatchObject({
        code: 'MATCH_QUEUE_FULL',
      });
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('cancels a queued run of the user and settles it', async () => {
      prisma.jobMatchRun.findFirst.mockResolvedValue({
        id: 'r',
        free: true,
        status: 'queued',
      });

      await queue.cancel(USER, 'r');

      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'r', status: 'queued' },
        data: expect.objectContaining({
          status: 'cancelled',
          error: 'CANCELLED',
        }),
      });
      expect(settlement.settleEnded).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'r', free: true }),
      );
    });

    it('answers 404 RUN_NOT_FOUND, and 409 RUN_NOT_CANCELLABLE once it runs', async () => {
      expect(await failure(queue.cancel(USER, 'r'))).toMatchObject({
        status: 404,
        code: 'RUN_NOT_FOUND',
      });

      prisma.jobMatchRun.findFirst.mockResolvedValue({
        id: 'r',
        free: false,
        status: 'queued',
      });
      prisma.jobMatchRun.updateMany.mockResolvedValue({ count: 0 });
      expect(await failure(queue.cancel(USER, 'r'))).toMatchObject({
        status: 409,
        code: 'RUN_NOT_CANCELLABLE',
        details: { status: 'running' },
      });
      expect(settlement.settleEnded).not.toHaveBeenCalled();
    });
  });

  describe('pump', () => {
    it('claims and executes the queued runs of the lane in queue order until none is left', async () => {
      const heads = [
        { id: 'one', free: false, created_at: new Date() },
        { id: 'two', free: false, created_at: new Date() },
      ];
      prisma.jobMatchRun.findFirst.mockImplementation(() =>
        Promise.resolve(heads.shift() ?? null),
      );

      await queue.pump(USER, 'single');

      expect(prisma.jobMatchRun.findFirst).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, lane: 'single', status: 'queued' },
        orderBy: { queue_seq: 'asc' },
        select: { id: true, free: true, created_at: true },
      });
      expect(
        prisma.jobMatchRun.updateMany.mock.calls.map(([args]) => args.where),
      ).toEqual([
        { id: 'one', status: 'queued' },
        { id: 'two', status: 'queued' },
      ]);
      expect(prisma.jobMatchRun.updateMany.mock.calls[0][0].data).toMatchObject(
        {
          status: 'running',
          started_at: expect.any(Date),
          lease_expires_at: expect.any(Date),
        },
      );
      expect(worker.execute.mock.calls.map(([run]) => run.id)).toEqual([
        'one',
        'two',
      ]);
    });

    it('stops when the lane already has a running run (P2002), and skips a head claimed elsewhere', async () => {
      prisma.jobMatchRun.findFirst
        .mockResolvedValueOnce({
          id: 'stolen',
          free: false,
          created_at: new Date(),
        })
        .mockResolvedValueOnce({
          id: 'blocked',
          free: false,
          created_at: new Date(),
        });
      prisma.jobMatchRun.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockRejectedValueOnce(uniqueViolation());

      await queue.pump(USER, 'bulk');

      expect(worker.execute).not.toHaveBeenCalled();
      expect(prisma.jobMatchRun.findFirst).toHaveBeenCalledTimes(2);
    });

    it('cancels a head queued for over 2 hours as EXPIRED and goes on', async () => {
      prisma.jobMatchRun.findFirst
        .mockResolvedValueOnce({
          id: 'old',
          free: true,
          created_at: new Date(Date.now() - 2 * HOUR - 1000),
        })
        .mockResolvedValueOnce(null);

      await queue.pump(USER, 'bulk');

      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'old', status: 'queued' },
        data: expect.objectContaining({
          status: 'cancelled',
          error: 'EXPIRED',
        }),
      });
      expect(settlement.settleEnded).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'old', free: true }),
      );
      expect(worker.execute).not.toHaveBeenCalled();
    });
  });

  it('recovers, then pumps only the lanes with queued runs and no running run', async () => {
    prisma.jobMatchRun.findMany.mockResolvedValue([
      { lane: 'bulk', status: 'running' },
      { lane: 'bulk', status: 'queued' },
      { lane: 'single', status: 'queued' },
    ]);

    await queue.recover(USER);

    expect(settlement.recoverExpired).toHaveBeenCalledWith(USER);
    expect(scheduler.schedule).toHaveBeenCalledTimes(1);
    expect(scheduler.schedule.mock.calls[0][0]).toContain('single lane');
  });

  it('positions a queued run among the queued runs of its lane', () => {
    const all = [
      { lane: 'bulk', status: 'running', queue_seq: 1 },
      { lane: 'bulk', status: 'queued', queue_seq: 2 },
      { lane: 'single', status: 'queued', queue_seq: 3 },
      { lane: 'bulk', status: 'queued', queue_seq: 4 },
    ];

    expect(queuePosition(all, { lane: 'bulk', queue_seq: 4 })).toBe(2);
    expect(queuePosition(all, { lane: 'single', queue_seq: 3 })).toBe(1);
  });
});
