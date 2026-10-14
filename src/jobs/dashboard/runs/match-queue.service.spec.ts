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

/** The reading call a run would make, sized from the profile. */
const READING_CALL = { promptChars: 8_000, items: 30, underWay: false };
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
      'create' | 'updateMany' | 'findUniqueOrThrow',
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
    'withBilledOperationLock' | 'activeRuns' | 'claimFreeMatchTx' | 'heldCents',
    jest.Mock
  >;
  let billing: Record<
    'estimateRunCostCents' | 'getBalanceCents' | 'largestAffordablePrefix',
    jest.Mock
  >;
  let pricing: { price: jest.Mock; readingEstimate: jest.Mock };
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
      claimFreeMatchTx: jest.fn().mockResolvedValue(true),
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
      readingEstimate: jest.fn().mockResolvedValue(null),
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
    it('reserves the profile reading a paid run will make', async () => {
      pricing.readingEstimate.mockResolvedValue(READING_CALL);

      await queue.enqueue(USER, input());

      expect(pricing.readingEstimate).toHaveBeenCalledWith(USER);
      expect(billing.estimateRunCostCents).toHaveBeenCalledWith(
        expect.any(Array),
        { reading: READING_CALL },
      );
    });

    it('inserts a queued paid bulk run with its reservation, then schedules the pump', async () => {
      runs = [
        active({ id: 'older', posting_ids: ['x'], queue_seq: 3 }),
        active({ id: 'card', lane: 'single', posting_ids: ['y'] }),
      ];
      const before = Date.now();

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

    it('answers 409 ESTIMATE_CHANGED when the paid estimate the user agreed to would be free now', async () => {
      expect(
        await failure(
          queue.enqueue(USER, input({ freeEligible: true, maxCostCents: 4.5 })),
        ),
      ).toMatchObject({
        status: 409,
        code: 'ESTIMATE_CHANGED',
        details: { estimatedCostCents: 0 },
      });
      expect(userState.claimFreeMatchTx).not.toHaveBeenCalled();
      expect(tx.jobMatchRun.create).not.toHaveBeenCalled();

      // A free estimate agreed to (0) runs free.
      await queue.enqueue(USER, input({ freeEligible: true, maxCostCents: 0 }));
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

  describe('enqueue a refresh', () => {
    /** 1.5 cents per job that is not free. */
    const costOf = (jobs: Array<{ free?: boolean }>) =>
      jobs.filter((job) => !job.free).length * 1.5;
    const refresh = (overrides: Partial<EnqueueInput> = {}) =>
      input({
        origin: 'refresh',
        selection: { kind: 'outdated', reasons: ['scorer'] },
        freePostingIds: new Set(['a', 'b', 'c']),
        ...overrides,
      });
    const created = () =>
      (
        tx.jobMatchRun.create.mock.calls[0] as [
          { data: Record<string, unknown> },
        ]
      )[0].data;

    beforeEach(() => {
      pricing.price.mockImplementation(
        (
          states: SelectedState[],
          _client: unknown,
          options: { freePostingIds?: ReadonlySet<string> } = {},
        ) =>
          Promise.resolve(
            states.map((s) => ({
              postingId: s.posting_id,
              listing: {},
              cached: true,
              ...(options.freePostingIds?.has(s.posting_id)
                ? { free: true }
                : {}),
            })),
          ),
      );
      billing.estimateRunCostCents.mockImplementation(
        (jobs: Array<{ free?: boolean }>) => costOf(jobs),
      );
      billing.largestAffordablePrefix.mockImplementation(
        (jobs: Array<{ free?: boolean }>, budget: number, max: number) => {
          let fits = 0;
          for (let k = 1; k <= Math.min(jobs.length, max); k++) {
            if (costOf(jobs.slice(0, k)) <= budget) fits = k;
          }
          return { jobs: fits, costCents: costOf(jobs.slice(0, fits)) };
        },
      );
    });

    it('queues a refresh by the scorer at 0 within a cap of 0, with the cache of any age, never the free match', async () => {
      await queue.enqueue(USER, refresh({ maxCostCents: 0 }));

      expect(pricing.price).toHaveBeenCalledWith(expect.any(Array), undefined, {
        anyAge: true,
        freePostingIds: new Set(['a', 'b', 'c']),
      });
      expect(created()).toMatchObject({
        origin: 'refresh',
        free: false,
        posting_ids: ['a', 'b', 'c'],
        estimated_cost_cents: 0,
        selection: { kind: 'outdated', reasons: ['scorer'] },
      });
      expect(userState.claimFreeMatchTx).not.toHaveBeenCalled();
    });

    it('scores what fits its cap, the free postings first, instead of refusing', async () => {
      await queue.enqueue(
        USER,
        refresh({ freePostingIds: new Set(['a']), maxCostCents: 2 }),
      );

      expect(created()).toMatchObject({
        posting_ids: ['a', 'b'],
        total: 2,
        estimated_cost_cents: 1.5,
      });
    });

    it('answers 409 with the whole estimate when its cap leaves nothing, 402 when the balance does', async () => {
      expect(
        await failure(
          queue.enqueue(
            USER,
            refresh({ freePostingIds: new Set(), maxCostCents: 1 }),
          ),
        ),
      ).toMatchObject({
        status: 409,
        code: 'ESTIMATE_CHANGED',
        details: { estimatedCostCents: 4.5 },
      });

      billing.getBalanceCents.mockResolvedValue(1);
      const error = await queue
        .enqueue(
          USER,
          refresh({ freePostingIds: new Set(), maxCostCents: 100 }),
        )
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(InsufficientFundsException);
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
        { reading: null },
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

    it('returns the auto run a second worker of the search run already queued', async () => {
      tx.jobMatchRun.create.mockRejectedValue(uniqueViolation());
      prisma.jobMatchRun.findFirst.mockResolvedValue({
        id: 'auto-0',
        total: 4,
        estimated_cost_cents: new Prisma.Decimal(6),
      });

      const decision = await queue.enqueueAuto(USER, autoInput());

      expect(prisma.jobMatchRun.findFirst).toHaveBeenCalledWith({
        where: { search_run_id: 'search-1', free: false },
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
