import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { InsufficientFundsException } from '../../../billing/billing.service';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import type { JobsBillingService } from '../jobs-billing.service';
import {
  type JobsUserStateService,
  reservedCents,
} from '../jobs-user-state.service';
import type { JobRunScheduler } from './job-run.scheduler';
import type {
  MatchPricingService,
  PricedPosting,
} from './match-pricing.service';
import {
  type AutoEnqueueInput,
  type EnqueueInput,
  MatchQueueService,
  queuePosition,
} from './match-queue.service';
import type { MatchRunSettlementService } from './match-run-settlement.service';
import type { MatchRunWorker } from './match-run.worker';
import type { SelectedState } from './score-selection.resolver';

/** Characters of the profile block every judge call of a run reads. */
const PROFILE_CHARS = 2_400;
const USER = 'auth0|queue';
const HOUR = 60 * 60 * 1000;

const LONG =
  'Build and ship product features with React and TypeScript. '.repeat(3);

const state = (id: string, posting: Record<string, unknown> = {}) =>
  ({
    posting_id: id,
    custom_description: null,
    match_scored_at: null,
    posting: { id, description: LONG, description_complete: true, ...posting },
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
      'create' | 'updateMany' | 'findUniqueOrThrow' | 'findMany',
      jest.Mock
    >;
    $queryRaw: jest.Mock;
    jobsUserSettings: { findUnique: jest.Mock };
    userJobState: { findMany: jest.Mock };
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
    | 'withBilledOperationLock'
    | 'activeRuns'
    | 'freeScoresLeft'
    | 'takeFreeScoresTx'
    | 'countFilledSections'
    | 'heldCents',
    jest.Mock
  >;
  let billing: Record<
    'estimateRunCostCents' | 'getBalanceCents' | 'largestAffordablePrefix',
    jest.Mock
  >;
  let pricing: { price: jest.Mock; profileChars: jest.Mock };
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
    freeLeft: 0,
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
        findMany: jest.fn().mockResolvedValue([]),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ remaining: 1 }]),
      userJobState: {
        findMany: jest.fn(
          ({ where }: { where: { posting_id: { in: string[] } } }) =>
            Promise.resolve(where.posting_id.in.map((id) => state(id))),
        ),
      },
      jobsUserSettings: {
        findUnique: jest.fn().mockResolvedValue({
          auto_score: true,
          auto_score_limit_cents: 500,
          score_settings_updated_at: null,
        }),
      },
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
      freeScoresLeft: jest.fn().mockResolvedValue(0),
      takeFreeScoresTx: jest.fn().mockResolvedValue(true),
      countFilledSections: jest.fn().mockResolvedValue(3),
      // Reservations as the real service sums them, with no ended run.
      heldCents: jest.fn(
        (
          _tx: unknown,
          _user: string,
          counted: Parameters<typeof reservedCents>[0],
        ) => Promise.resolve(reservedCents(counted)),
      ),
    };
    billing = {
      estimateRunCostCents: jest.fn((jobs: unknown[]) => jobs.length * 1.5),
      getBalanceCents: jest.fn().mockResolvedValue(100),
      // Every job costs 1.5 cents: the largest k with 1.5k <= budget.
      largestAffordablePrefix: jest.fn(
        (jobs: unknown[], budget: number, max: number) => {
          const fits = Math.max(
            0,
            Math.min(jobs.length, max, Math.floor(budget / 1.5)),
          );
          return { jobs: fits, costCents: fits * 1.5 };
        },
      ),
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
      profileChars: jest.fn().mockResolvedValue(PROFILE_CHARS),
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
    it('reserves the judge calls of a paid run, sized from the profile', async () => {
      await queue.enqueue(USER, input());

      expect(pricing.profileChars).toHaveBeenCalledWith(USER);
      expect(pricing.price).toHaveBeenCalledWith(expect.any(Array));
      expect(billing.estimateRunCostCents).toHaveBeenCalledWith(
        expect.any(Array),
        { profileChars: PROFILE_CHARS },
      );
    });

    it('inserts a queued paid bulk run with its reservation, then schedules the pump', async () => {
      runs = [
        active({ id: 'older', posting_ids: ['x'], queue_seq: 3 }),
        active({ id: 'card', lane: 'single', posting_ids: ['y'] }),
      ];
      const before = Date.now();

      const queued = await queue.enqueue(USER, input({ notFound: ['gone'] }));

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
          lease_expires_at: expect.any(Date),
        },
      });
      // The end of its queue TTL, for instances on the previous release.
      const [[{ data }]] = tx.jobMatchRun.create.mock.calls as Array<
        [{ data: { lease_expires_at: Date } }]
      >;
      expect(data.lease_expires_at.getTime()).toBeGreaterThanOrEqual(
        before + 2 * HOUR,
      );
      expect(data.lease_expires_at.getTime()).toBeLessThanOrEqual(
        Date.now() + 2 * HOUR,
      );
      expect(queued.queuePosition).toBe(2);
      // The balance is read through the lock's transaction.
      expect(billing.getBalanceCents).toHaveBeenCalledWith(USER, tx);
      expect(scheduler.schedule).toHaveBeenCalledTimes(1);
      expect(userState.takeFreeScoresTx).not.toHaveBeenCalled();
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

    it('answers NOTHING_TO_SCORE, saying why, when the selection left out every job as not scorable', async () => {
      runs = [];
      expect(
        await failure(
          queue.enqueue(
            USER,
            input({ states: [], queuedIds: [], unscorable: 3 }),
          ),
        ),
      ).toMatchObject({
        status: 409,
        code: 'NOTHING_TO_SCORE',
        message:
          'None of these jobs can be scored: their descriptions are too short.',
        details: { alreadyQueued: 0, unscorable: 3 },
        params: { variant: 'tooShort' },
      });
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
    });

    it('keeps the already scored or waiting text when nothing was left out as not scorable, or some jobs are pending', async () => {
      runs = [];
      // An empty selection (ids [], or filters/top with nothing unscored).
      const empty = await failure(
        queue.enqueue(
          USER,
          input({ states: [], queuedIds: [], alreadyQueued: 0 }),
        ),
      );
      expect(empty).toMatchObject({
        status: 409,
        code: 'NOTHING_TO_SCORE',
        message:
          'All of these jobs are already scored or waiting to be scored.',
      });
      expect(empty.details).toEqual({ alreadyQueued: 0 });
      expect(empty).toMatchObject({ params: { variant: 'queued' } });

      // Some left out as not scorable, the rest pending.
      const mixed = await failure(
        queue.enqueue(
          USER,
          input({ states: [], queuedIds: [], alreadyQueued: 2, unscorable: 1 }),
        ),
      );
      expect(mixed).toMatchObject({
        message:
          'All of these jobs are already scored or waiting to be scored.',
        details: { alreadyQueued: 2, unscorable: 1 },
        params: { variant: 'queued' },
      });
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

    it('takes one free score per job in the same transaction and reserves nothing', async () => {
      userState.freeScoresLeft.mockResolvedValue(25);

      const queued = await queue.enqueue(USER, input({ freeLeft: 25 }));

      expect(userState.freeScoresLeft).toHaveBeenCalledWith(USER, tx);
      expect(userState.takeFreeScoresTx).toHaveBeenCalledWith(tx, USER, 3);
      expect(tx.jobMatchRun.create.mock.calls[0][0].data).toMatchObject({
        free: true,
        estimated_cost_cents: null,
        posting_ids: ['a', 'b', 'c'],
        total: 3,
      });
      expect(billing.getBalanceCents).not.toHaveBeenCalled();
      expect(queued.run.free).toBe(true);
    });

    it('queues only the first jobs, up to the free scores left under the lock', async () => {
      userState.freeScoresLeft.mockResolvedValue(2);

      await queue.enqueue(USER, input({ freeLeft: 25 }));

      expect(userState.takeFreeScoresTx).toHaveBeenCalledWith(tx, USER, 2);
      expect(tx.jobMatchRun.create.mock.calls[0][0].data).toMatchObject({
        free: true,
        posting_ids: ['a', 'b'],
        total: 2,
      });
    });

    it('none left under the lock is 409 FREE_MATCH_UNAVAILABLE with expectFree, never a paid run', async () => {
      userState.freeScoresLeft.mockResolvedValue(0);

      expect(
        await failure(
          queue.enqueue(USER, input({ freeLeft: 3, expectFree: true })),
        ),
      ).toMatchObject({
        code: 'FREE_MATCH_UNAVAILABLE',
        message: 'No free scores are left.',
      });
      expect(userState.takeFreeScoresTx).not.toHaveBeenCalled();
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
    });

    it('none left under the lock without expectFree is priced as a paid run', async () => {
      userState.freeScoresLeft.mockResolvedValue(0);

      await queue.enqueue(USER, input({ freeLeft: 3 }));

      expect(tx.jobMatchRun.create.mock.calls[0][0].data).toMatchObject({
        free: false,
        estimated_cost_cents: 4.5,
        total: 3,
      });
    });

    it('a refused take is priced as a paid run of every job', async () => {
      userState.freeScoresLeft.mockResolvedValue(2);
      userState.takeFreeScoresTx.mockResolvedValue(false);

      await queue.enqueue(USER, input({ freeLeft: 25 }));

      expect(tx.jobMatchRun.create.mock.calls[0][0].data).toMatchObject({
        free: false,
        estimated_cost_cents: 4.5,
        posting_ids: ['a', 'b', 'c'],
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

    it('answers 409 ESTIMATE_CHANGED when the paid estimate the user agreed to would be free now', async () => {
      userState.freeScoresLeft.mockResolvedValue(25);
      expect(
        await failure(
          queue.enqueue(USER, input({ freeLeft: 25, maxCostCents: 4.5 })),
        ),
      ).toMatchObject({
        status: 409,
        code: 'ESTIMATE_CHANGED',
        details: { estimatedCostCents: 0 },
      });
      expect(userState.takeFreeScoresTx).not.toHaveBeenCalled();
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();

      // A free estimate agreed to (0) runs free.
      await queue.enqueue(USER, input({ freeLeft: 25, maxCostCents: 0 }));
      expect(tx.jobMatchRun.create.mock.calls[0][0].data).toMatchObject({
        free: true,
      });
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

  describe('enqueueAuto', () => {
    const priced = (count: number, prefix = 'j') =>
      Array.from(
        { length: count },
        (_, i) =>
          ({
            postingId: `${prefix}${i}`,
            listing: {},
            cached: false,
          }) as unknown as PricedPosting,
      );
    /**
     * `readCandidates` over `pool` (scorable, in relevance order) as the
     * auto-score service reads it: the pending ones counted, the first
     * `take` others kept.
     */
    const reading = (pool: PricedPosting[], unscorable = 0) =>
      jest.fn((_tx: unknown, pendingIds: ReadonlySet<string>, take: number) => {
        const left = pool.filter((job) => !pendingIds.has(job.postingId));
        return Promise.resolve({
          candidates: pool.length,
          inOtherRuns: pool.length - left.length,
          unscorable,
          jobs: left.slice(0, take),
        });
      });
    const autoInput = (
      overrides: Partial<AutoEnqueueInput> = {},
    ): AutoEnqueueInput => ({
      searchRunId: 'search-1',
      limitAtStartCents: 150,
      readCandidates: reading(priced(4)),
      selection: { kind: 'auto', searchRunId: 'search-1', filters: {} },
      ...overrides,
    });

    it('packs every candidate within the limit into a queued paid auto run', async () => {
      const decision = await queue.enqueueAuto(USER, autoInput());

      expect(tx.jobMatchRun.create).toHaveBeenCalledWith({
        data: {
          auth0_user_id: USER,
          status: 'queued',
          origin: 'auto',
          lane: 'bulk',
          posting_ids: ['j0', 'j1', 'j2', 'j3'],
          total: 4,
          free: false,
          estimated_cost_cents: 6,
          selection: { kind: 'auto', searchRunId: 'search-1', filters: {} },
          search_run_id: 'search-1',
          lease_expires_at: expect.any(Date),
        },
      });
      expect(decision).toMatchObject({
        skipReason: null,
        limitCents: 150,
        candidates: 4,
        inOtherRuns: 0,
        unscorable: 0,
        queued: 4,
        stoppedBy: null,
        estimatedCostCents: 6,
        balanceCents: 100,
        availableCents: 100,
      });
      expect(billing.getBalanceCents).toHaveBeenCalledWith(USER, tx);
      expect(scheduler.schedule).toHaveBeenCalledTimes(1);
    });

    it('queues a free auto run of as many candidates as free scores are left, reading no limit or balance', async () => {
      userState.freeScoresLeft.mockResolvedValue(3);

      const decision = await queue.enqueueAuto(USER, autoInput());

      expect(userState.freeScoresLeft).toHaveBeenCalledWith(USER, tx);
      expect(userState.takeFreeScoresTx).toHaveBeenCalledWith(tx, USER, 3);
      expect(tx.jobMatchRun.create).toHaveBeenCalledWith({
        data: {
          auth0_user_id: USER,
          status: 'queued',
          origin: 'auto',
          lane: 'bulk',
          posting_ids: ['j0', 'j1', 'j2'],
          total: 3,
          free: true,
          estimated_cost_cents: null,
          selection: { kind: 'auto', searchRunId: 'search-1', filters: {} },
          search_run_id: 'search-1',
          lease_expires_at: expect.any(Date),
        },
      });
      expect(decision).toMatchObject({
        skipReason: null,
        candidates: 4,
        queued: 3,
        stoppedBy: null,
        estimatedCostCents: 0,
        balanceCents: null,
        availableCents: null,
      });
      expect(billing.getBalanceCents).not.toHaveBeenCalled();
      expect(billing.largestAffordablePrefix).not.toHaveBeenCalled();
      expect(scheduler.schedule).toHaveBeenCalledTimes(1);
    });

    it('takes every candidate free when more free scores are left than candidates', async () => {
      userState.freeScoresLeft.mockResolvedValue(25);

      const decision = await queue.enqueueAuto(USER, autoInput());

      expect(userState.takeFreeScoresTx).toHaveBeenCalledWith(tx, USER, 4);
      expect(decision).toMatchObject({ queued: 4, estimatedCostCents: 0 });
    });

    it('skips a free run with auto-score turned off since the search started', async () => {
      userState.freeScoresLeft.mockResolvedValue(25);
      tx.jobsUserSettings.findUnique.mockResolvedValue({
        auto_score: false,
        auto_score_limit_cents: 500,
        score_settings_updated_at: new Date(),
      });

      const decision = await queue.enqueueAuto(USER, autoInput());

      expect(decision).toMatchObject({ run: null, skipReason: 'disabled' });
      expect(userState.takeFreeScoresTx).not.toHaveBeenCalled();
    });

    it('reads the candidates in the lock transaction, one more than fits', async () => {
      const readCandidates = reading(priced(4), 2);

      const decision = await queue.enqueueAuto(
        USER,
        autoInput({ readCandidates }),
      );

      expect(readCandidates).toHaveBeenCalledWith(tx, new Set(), 201);
      expect(decision).toMatchObject({ candidates: 4, unscorable: 2 });
    });

    it('applies the lower of the snapshot and the current limit, and stops at it', async () => {
      tx.jobsUserSettings.findUnique.mockResolvedValue({
        auto_score: true,
        auto_score_limit_cents: 30,
        score_settings_updated_at: new Date(),
      });

      const decision = await queue.enqueueAuto(
        USER,
        autoInput({ readCandidates: reading(priced(40)) }),
      );

      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        30,
        200,
        { profileChars: PROFILE_CHARS },
      );
      expect(decision).toMatchObject({
        limitCents: 30,
        queued: 20,
        stoppedBy: 'cost_limit',
        estimatedCostCents: 30,
      });
    });

    it('stops at the balance net of the reservations when it is below the limit', async () => {
      billing.getBalanceCents.mockResolvedValue(20);
      runs = [active({ estimated_cost_cents: new Prisma.Decimal(5) })];

      const decision = await queue.enqueueAuto(
        USER,
        autoInput({ readCandidates: reading(priced(40)) }),
      );

      expect(decision).toMatchObject({
        queued: 10,
        stoppedBy: 'balance',
        availableCents: 15,
      });
    });

    it('stops at 200 jobs when the next one still fits', async () => {
      billing.getBalanceCents.mockResolvedValue(10_000);

      const decision = await queue.enqueueAuto(
        USER,
        autoInput({
          limitAtStartCents: 500,
          readCandidates: reading(priced(250)),
        }),
      );

      expect(decision).toMatchObject({
        candidates: 250,
        queued: 200,
        stoppedBy: 'job_cap',
      });
    });

    it('stops at the room left under the 500 pending postings with queue_cap', async () => {
      billing.getBalanceCents.mockResolvedValue(10_000);
      runs = [
        active({
          posting_ids: priced(400, 'w').map((job) => job.postingId),
          estimated_cost_cents: null,
        }),
      ];
      const readCandidates = reading(priced(250));

      const decision = await queue.enqueueAuto(
        USER,
        autoInput({ limitAtStartCents: 500, readCandidates }),
      );

      expect(readCandidates.mock.calls[0][2]).toBe(101);
      expect(decision).toMatchObject({
        candidates: 250,
        inOtherRuns: 0,
        queued: 100,
        stoppedBy: 'queue_cap',
      });
    });

    it('leaves pending candidates out and counts them as in other runs, the counts adding up', async () => {
      runs = [active({ posting_ids: ['j0', 'j1', 'other'] })];
      const readCandidates = reading(priced(6));
      // 1 cent held by that run: room for one job.
      billing.getBalanceCents.mockResolvedValue(2.5);

      const decision = await queue.enqueueAuto(
        USER,
        autoInput({ readCandidates }),
      );

      expect(readCandidates).toHaveBeenCalledWith(
        tx,
        new Set(['j0', 'j1', 'other']),
        201,
      );
      expect(tx.jobMatchRun.create.mock.calls[0][0].data.posting_ids).toEqual([
        'j2',
      ]);
      expect(decision).toMatchObject({
        candidates: 6,
        inOtherRuns: 2,
        queued: 1,
        stoppedBy: 'balance',
      });
    });

    it('reports the available balance as 0 when the paid runs hold more than the balance', async () => {
      billing.getBalanceCents.mockResolvedValue(1);
      runs = [active({ estimated_cost_cents: new Prisma.Decimal(5) })];

      const decision = await queue.enqueueAuto(USER, autoInput());

      expect(decision).toMatchObject({
        skipReason: 'insufficient_balance',
        balanceCents: 1,
        availableCents: 0,
      });
    });

    it.each([
      [
        'disabled',
        (): void => {
          tx.jobsUserSettings.findUnique.mockResolvedValue({
            auto_score: false,
            auto_score_limit_cents: 100,
            score_settings_updated_at: new Date(),
          });
        },
        { candidates: 4, inOtherRuns: 0 },
      ],
      [
        'no_candidates',
        (): void => {
          runs = [active({ posting_ids: ['j0', 'j1', 'j2', 'j3'] })];
        },
        { candidates: 4, inOtherRuns: 4 },
      ],
      [
        'queue_full',
        (): void => {
          runs = Array.from({ length: 20 }, (_, i) => active({ id: `r${i}` }));
        },
        {},
      ],
      [
        'insufficient_balance',
        (): void => {
          billing.getBalanceCents.mockResolvedValue(1);
        },
        { requiredCents: 1.5, balanceCents: 1, availableCents: 1 },
      ],
      [
        'limit_too_low',
        (): void => undefined,
        { requiredCents: 1.5, limitCents: 1 },
      ],
    ] as const)(
      'skips with %s and queues nothing',
      async (skipReason, arrange, more) => {
        arrange();

        const decision = await queue.enqueueAuto(
          USER,
          autoInput(
            skipReason === 'limit_too_low' ? { limitAtStartCents: 1 } : {},
          ),
        );

        expect(decision).toMatchObject({
          run: null,
          skipReason,
          queued: 0,
          ...more,
        });
        expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
        expect(scheduler.schedule).not.toHaveBeenCalled();
      },
    );

    it('returns the auto-score run the search run already has, under the lock, taking no free score and inserting no paid run after a free one', async () => {
      userState.freeScoresLeft.mockResolvedValue(0);
      tx.jobMatchRun.findMany.mockResolvedValue([
        // The automatic free match an older search run queued is not it.
        {
          id: 'old-free-match',
          total: 25,
          free: true,
          selection: { kind: 'ids' },
        },
        {
          id: 'free-auto',
          total: 3,
          estimated_cost_cents: null,
          free: true,
          selection: { kind: 'auto', searchRunId: 'search-1' },
        },
      ]);

      const decision = await queue.enqueueAuto(USER, autoInput());

      expect(tx.jobMatchRun.findMany).toHaveBeenCalledWith({
        where: { search_run_id: 'search-1', origin: 'auto' },
      });
      expect(decision).toMatchObject({
        run: { id: 'free-auto' },
        skipReason: null,
        limitCents: 150,
        candidates: 3,
        inOtherRuns: 0,
        unscorable: 0,
        queued: 3,
        stoppedBy: null,
        estimatedCostCents: 0,
      });
      expect(userState.takeFreeScoresTx).not.toHaveBeenCalled();
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
      expect(billing.getBalanceCents).not.toHaveBeenCalled();
    });

    it('returns the auto run a second worker of the search run already queued', async () => {
      tx.jobMatchRun.create.mockRejectedValue(uniqueViolation());
      prisma.jobMatchRun.findMany.mockResolvedValue([
        // The automatic free match an older search run queued is not it.
        {
          id: 'old-free-match',
          total: 25,
          free: true,
          selection: { kind: 'ids' },
        },
        {
          id: 'auto-0',
          total: 4,
          estimated_cost_cents: new Prisma.Decimal(6),
          free: false,
          selection: { kind: 'auto', searchRunId: 'search-1' },
        },
      ]);

      const decision = await queue.enqueueAuto(USER, autoInput());

      expect(prisma.jobMatchRun.findMany).toHaveBeenCalledWith({
        where: { search_run_id: 'search-1', origin: 'auto' },
      });
      expect(decision).toMatchObject({
        run: { id: 'auto-0' },
        candidates: 4,
        inOtherRuns: 0,
        unscorable: 0,
        queued: 4,
        estimatedCostCents: 6,
      });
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

    it("answers 404 JOB_NOT_FOUND for another user's pasted posting: only the caller's own state row is read", async () => {
      // A pasted posting has a state row for the user who pasted it only.
      prisma.userJobState.findUnique.mockResolvedValue(null);

      expect(
        await failure(queue.scoreCard('auth0|someone-else', 'pasted')),
      ).toMatchObject({ status: 404, code: 'JOB_NOT_FOUND' });
      expect(prisma.userJobState.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id_posting_id: {
              auth0_user_id: 'auth0|someone-else',
              posting_id: 'pasted',
            },
          },
        }),
      );
    });

    it.each([
      ['only the source excerpt', { description_complete: false }],
      ['too little description', { description: 'Senior React developer.' }],
    ])(
      'refuses a posting with %s with 422 DESCRIPTION_TOO_SHORT before any lock or queue change',
      async (_label, posting) => {
        runs = [active({ id: 'holder', posting_ids: ['p'] })];
        prisma.userJobState.findUnique.mockResolvedValue(state('p', posting));

        expect(await failure(queue.scoreCard(USER, 'p'))).toMatchObject({
          status: 422,
          code: 'DESCRIPTION_TOO_SHORT',
          message:
            'This job only has a short description. Add its full description to score it.',
        });
        expect(userState.withBilledOperationLock).not.toHaveBeenCalled();
        expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
        expect(tx.jobMatchRun.updateMany).not.toHaveBeenCalled();
        expect(scheduler.schedule).not.toHaveBeenCalled();
      },
    );

    it('scores an excerpt once its full description was pasted', async () => {
      prisma.userJobState.findUnique.mockResolvedValue({
        ...state('p', { description_complete: false, description: 'Teaser.' }),
        custom_description: LONG,
      });

      const card = await queue.scoreCard(USER, 'p');

      expect(card.scoring).toBe('queued');
      expect(tx.jobMatchRun.create).toHaveBeenCalledTimes(1);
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

    it('queues a single-lane run for a posting the running run already scored, as the feed shows it scored', async () => {
      const startedAt = new Date('2026-10-21T10:00:00.000Z');
      runs = [
        active({
          id: 'holder',
          status: 'running',
          posting_ids: ['p', 'q'],
          started_at: startedAt,
        }),
      ];
      prisma.userJobState.findUnique.mockResolvedValue({
        ...state('p'),
        match_scored_at: new Date('2026-10-21T10:00:30.000Z'),
      });

      const card = await queue.scoreCard(USER, 'p');

      expect(card.scoring).toBe('queued');
      expect(tx.jobMatchRun.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          origin: 'card',
          lane: 'single',
          posting_ids: ['p'],
        }),
      });
    });

    it('still reports the running run for a posting scored before it started', async () => {
      runs = [
        active({
          id: 'holder',
          status: 'running',
          posting_ids: ['p'],
          started_at: new Date('2026-10-21T10:00:00.000Z'),
        }),
      ];
      prisma.userJobState.findUnique.mockResolvedValue({
        ...state('p'),
        match_scored_at: new Date('2026-10-20T10:00:00.000Z'),
      });

      const card = await queue.scoreCard(USER, 'p');

      expect(card).toMatchObject({ scoring: 'scoring', run: { id: 'holder' } });
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
    });

    it('answers 422 PROFILE_EMPTY for a profile with no filled section, before any lock', async () => {
      userState.countFilledSections.mockResolvedValue(0);

      expect(await failure(queue.scoreCard(USER, 'p'))).toMatchObject({
        status: 422,
        code: 'PROFILE_EMPTY',
      });
      expect(userState.withBilledOperationLock).not.toHaveBeenCalled();
    });

    it('inserts a free single-lane card run while free scores are left, taking one and checking no balance', async () => {
      userState.freeScoresLeft.mockResolvedValue(4);

      const card = await queue.scoreCard(USER, 'p');

      expect(userState.freeScoresLeft).toHaveBeenCalledWith(USER, tx);
      expect(userState.takeFreeScoresTx).toHaveBeenCalledWith(tx, USER, 1);
      expect(tx.jobMatchRun.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          origin: 'card',
          lane: 'single',
          posting_ids: ['p'],
          free: true,
          estimated_cost_cents: null,
        }),
      });
      expect(billing.getBalanceCents).not.toHaveBeenCalled();
      expect(card).toMatchObject({ scoring: 'queued' });
    });

    it('appends a free card to the newest queued free single-lane run, never to a paid one', async () => {
      userState.freeScoresLeft.mockResolvedValue(4);
      runs = [
        active({
          id: 'free-roomy',
          lane: 'single',
          free: true,
          estimated_cost_cents: null,
          total: 2,
          queue_seq: 1,
        }),
        active({ id: 'paid-roomy', lane: 'single', total: 4, queue_seq: 2 }),
      ];

      await queue.scoreCard(USER, 'p');

      expect(tx.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'free-roomy', status: 'queued', total: { lt: 10 } },
        data: { posting_ids: { push: 'p' }, total: { increment: 1 } },
      });
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
    });

    it('appends a paid card to the newest queued paid single-lane run, never to a free one', async () => {
      runs = [
        active({ id: 'paid-roomy', lane: 'single', total: 4, queue_seq: 1 }),
        active({
          id: 'free-roomy',
          lane: 'single',
          free: true,
          estimated_cost_cents: null,
          total: 2,
          queue_seq: 2,
        }),
      ];

      await queue.scoreCard(USER, 'p');

      expect(tx.jobMatchRun.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'paid-roomy' }),
        }),
      );
      expect(userState.takeFreeScoresTx).not.toHaveBeenCalled();
    });

    it('inserts a new paid single-lane card run when no free score is left', async () => {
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
          lease_expires_at: expect.any(Date),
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
      expect(sql.join('?')).toContain('estimated_cost_cents = ?');
      expect(sql.join('?')).toContain("status = 'queued'");
      // An emptied run holds nothing; only the card is priced.
      expect(params).toEqual(['p', new Prisma.Decimal(0), 'bulk', 'p']);
      expect(pricing.price).toHaveBeenCalledTimes(1);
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

    it.each([
      ['the posting share', 4.5, 3],
      ['at most the card estimate when the rest got cheaper', 9, 7.5],
      ['nothing when the rest costs more now', 2, 2],
    ])(
      'moves a posting out of a queued paid bulk run, whose reservation gives up %s',
      async (_label, before, after) => {
        runs = [
          active({
            id: 'bulk',
            posting_ids: ['q', 'p', 'r'],
            estimated_cost_cents: new Prisma.Decimal(before),
          }),
        ];

        await queue.scoreCard(USER, 'p');

        // The rest priced as it is now, in run order, under the lock.
        expect(pricing.price).toHaveBeenLastCalledWith(
          [state('q'), state('r')],
          tx,
        );
        const [, ...params] = tx.$queryRaw.mock.calls[0] as unknown[];
        expect(params).toEqual(['p', new Prisma.Decimal(after), 'bulk', 'p']);
      },
    );

    it('keeps a bulk run without an estimate as it is', async () => {
      runs = [
        active({
          id: 'bulk',
          posting_ids: ['p', 'q'],
          estimated_cost_cents: null,
        }),
      ];

      await queue.scoreCard(USER, 'p');

      const [, ...params] = tx.$queryRaw.mock.calls[0] as unknown[];
      expect(params).toEqual(['p', null, 'bulk', 'p']);
      expect(tx.userJobState.findMany).not.toHaveBeenCalled();
    });

    it('checks only what the card adds to the reservation the bulk run gives up', async () => {
      runs = [
        active({
          id: 'bulk',
          posting_ids: ['p', 'q', 'r'],
          estimated_cost_cents: new Prisma.Decimal(4.5),
        }),
      ];
      billing.getBalanceCents.mockResolvedValue(4.5);

      const card = await queue.scoreCard(USER, 'p');

      expect(card.scoring).toBe('queued');
      expect(userState.heldCents).toHaveBeenCalledWith(tx, USER, [
        expect.objectContaining({
          id: 'bulk',
          estimated_cost_cents: new Prisma.Decimal(3),
        }),
      ]);

      billing.getBalanceCents.mockResolvedValue(4.4);
      runs = [
        active({
          id: 'bulk',
          posting_ids: ['p', 'q', 'r'],
          estimated_cost_cents: new Prisma.Decimal(4.5),
        }),
      ];
      await expect(queue.scoreCard(USER, 'p')).rejects.toBeInstanceOf(
        InsufficientFundsException,
      );
    });

    it('reports scoring in the bulk run when it was claimed before the move', async () => {
      runs = [active({ id: 'bulk', posting_ids: ['p', 'q'] })];
      tx.$queryRaw.mockResolvedValue([]);

      const card = await queue.scoreCard(USER, 'p');

      expect(card).toMatchObject({ scoring: 'scoring', run: { id: 'bulk' } });
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();
      expect(scheduler.schedule).not.toHaveBeenCalled();
    });

    it('answers 402 before creating the card run (the move rolls back with it), and 409 MATCH_QUEUE_FULL before any write', async () => {
      billing.getBalanceCents.mockResolvedValue(1);
      runs = [active({ id: 'bulk', posting_ids: ['p'] })];
      await expect(queue.scoreCard(USER, 'p')).rejects.toBeInstanceOf(
        InsufficientFundsException,
      );
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();

      tx.$queryRaw.mockClear();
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

    it('claims no further run once the app shuts down, leaving the rest queued', async () => {
      const stopping = { value: false };
      Object.defineProperty(scheduler, 'isStopping', {
        get: () => stopping.value,
      });
      prisma.jobMatchRun.findFirst.mockResolvedValue({
        id: 'next',
        free: false,
        created_at: new Date(),
      });
      // The app starts shutting down while the first run executes.
      worker.execute.mockImplementationOnce(() => {
        stopping.value = true;
        return Promise.resolve();
      });

      await queue.pump(USER, 'single');

      expect(worker.execute).toHaveBeenCalledTimes(1);
      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.jobMatchRun.findFirst).toHaveBeenCalledTimes(1);
    });

    it('claims nothing when the app starts shutting down while it reads the head', async () => {
      const stopping = { value: false };
      Object.defineProperty(scheduler, 'isStopping', {
        get: () => stopping.value,
      });
      // Past the check at the top of its turn, awaiting the head.
      prisma.jobMatchRun.findFirst.mockImplementationOnce(() => {
        stopping.value = true;
        return Promise.resolve({
          id: 'next',
          free: false,
          created_at: new Date(),
        });
      });

      await queue.pump(USER, 'single');

      expect(prisma.jobMatchRun.updateMany).not.toHaveBeenCalled();
      expect(worker.execute).not.toHaveBeenCalled();
    });

    it('claims nothing after an expired head it cancelled once the app shuts down meanwhile', async () => {
      const stopping = { value: false };
      Object.defineProperty(scheduler, 'isStopping', {
        get: () => stopping.value,
      });
      prisma.jobMatchRun.findFirst.mockResolvedValue({
        id: 'old',
        free: false,
        created_at: new Date(Date.now() - 3 * 60 * 60 * 1000),
      });
      // Shutdown starts while the expired head is cancelled.
      prisma.jobMatchRun.updateMany.mockImplementationOnce(() => {
        stopping.value = true;
        return Promise.resolve({ count: 1 });
      });

      await queue.pump(USER, 'single');

      expect(
        prisma.jobMatchRun.updateMany.mock.calls.map(
          ([args]) => args.data.status,
        ),
      ).toEqual(['cancelled']);
      expect(prisma.jobMatchRun.findFirst).toHaveBeenCalledTimes(1);
      expect(worker.execute).not.toHaveBeenCalled();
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
