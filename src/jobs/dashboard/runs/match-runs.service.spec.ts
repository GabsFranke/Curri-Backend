import { BadRequestException, HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import { jobNotFoundError } from '../../dto/jobs-http-errors';
import type { JobsBillingService } from '../jobs-billing.service';
import {
  type JobsUserStateService,
  reservedCents,
} from '../jobs-user-state.service';
import type { MatchPricingService } from './match-pricing.service';
import type { MatchQueueService } from './match-queue.service';
import { MatchRunsService, requestedSelection } from './match-runs.service';
import type {
  ResolvedSelection,
  ScoreSelectionResolver,
} from './score-selection.resolver';

/** The reading call a run would make, sized from the profile. */
const READING_CALL = { promptChars: 8_000, items: 30, underWay: false };
const USER = 'auth0|match-runs';
const ID = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const SCORED_AT = new Date('2026-10-09T10:00:00Z');

const state = (n: number, scored = false) => ({
  posting_id: ID(n),
  custom_description: null,
  match_scored_at: scored ? SCORED_AT : null,
  posting: { id: ID(n) },
});

const runRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'run-new',
  auth0_user_id: USER,
  status: 'queued',
  origin: 'manual',
  lane: 'bulk',
  queue_seq: 1,
  search_run_id: null,
  estimated_cost_cents: new Prisma.Decimal('2.5'),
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
  lease_expires_at: null,
  started_at: null,
  finished_at: null,
  created_at: new Date('2026-10-08T10:00:00Z'),
  updated_at: new Date('2026-10-08T10:00:00Z'),
  ...overrides,
});

const activeRun = (overrides: Record<string, unknown>) => ({
  id: 'active',
  status: 'queued',
  lane: 'bulk',
  free: false,
  posting_ids: [] as string[],
  skipped: [],
  estimated_cost_cents: null,
  queue_seq: 1,
  ...overrides,
});

const resolution = (
  overrides: Partial<ResolvedSelection> = {},
): ResolvedSelection => ({
  kind: 'ids',
  states: [state(1), state(2, true)] as unknown as ResolvedSelection['states'],
  notFound: [],
  matchingJobs: 2,
  alreadyQueuedJobs: 0,
  unscorableJobs: 0,
  freePostingIds: new Set(),
  cap: 50,
  capped: false,
  json: { kind: 'ids', postingIds: [ID(1), ID(2)] },
  ...overrides,
});

describe('requestedSelection', () => {
  it('reads the legacy postingIds as an ids selection', () => {
    expect(requestedSelection({ postingIds: [ID(1)] })).toEqual({
      kind: 'ids',
      postingIds: [ID(1)],
    });
    const top = { kind: 'top' as const, n: 3 };
    expect(requestedSelection({ selection: top })).toBe(top);
  });

  it('answers 400 unless exactly one of the two is sent, null counting as not sent', () => {
    for (const request of [
      {},
      { postingIds: [ID(1)], selection: { kind: 'top' as const, n: 1 } },
      { selection: null },
      { postingIds: null },
      { selection: null, postingIds: null },
    ]) {
      expect(() => requestedSelection(request)).toThrow(BadRequestException);
    }
    expect(
      requestedSelection({ selection: null, postingIds: [ID(1)] }),
    ).toEqual({ kind: 'ids', postingIds: [ID(1)] });
  });
});

describe('MatchRunsService', () => {
  let prisma: {
    jobMatchRun: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
    };
  };
  let userState: Record<
    'isFreeMatchUsed' | 'countFilledSections' | 'activeRuns' | 'heldCents',
    jest.Mock
  >;
  let billing: Record<
    'getBalanceCents' | 'estimateRunCostCents' | 'largestAffordablePrefix',
    jest.Mock
  >;
  let pricing: { price: jest.Mock; readingEstimate: jest.Mock };
  let selections: { resolve: jest.Mock };
  let queue: Record<'recover' | 'enqueue' | 'scoreCard' | 'cancel', jest.Mock>;
  let service: MatchRunsService;

  beforeEach(() => {
    prisma = {
      jobMatchRun: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(1),
      },
    };
    userState = {
      isFreeMatchUsed: jest.fn().mockResolvedValue(true),
      countFilledSections: jest.fn().mockResolvedValue(5),
      activeRuns: jest.fn().mockResolvedValue([]),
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
      getBalanceCents: jest.fn().mockResolvedValue(100),
      estimateRunCostCents: jest.fn().mockReturnValue(2.5),
      largestAffordablePrefix: jest
        .fn()
        .mockReturnValue({ jobs: 2, costCents: 2.5 }),
    };
    pricing = {
      price: jest.fn((states: Array<{ posting_id: string }>) =>
        Promise.resolve(
          states.map((s, index) => ({
            postingId: s.posting_id,
            listing: {},
            cached: index === 0,
          })),
        ),
      ),
      readingEstimate: jest.fn().mockResolvedValue(null),
    };
    selections = { resolve: jest.fn().mockResolvedValue(resolution()) };
    queue = {
      recover: jest.fn().mockResolvedValue(undefined),
      enqueue: jest.fn().mockResolvedValue({ run: runRow(), queuePosition: 3 }),
      scoreCard: jest.fn(),
      cancel: jest.fn(),
    };
    service = new MatchRunsService(
      prisma as unknown as PrismaService,
      userState as unknown as JobsUserStateService,
      billing as unknown as JobsBillingService,
      pricing as unknown as MatchPricingService,
      selections as unknown as ScoreSelectionResolver,
      queue as unknown as MatchQueueService,
    );
  });

  describe('estimate', () => {
    it('estimates the resolved selection net of the reservations, with the queue ahead', async () => {
      userState.activeRuns.mockResolvedValue([
        activeRun({
          id: 'bulk-running',
          status: 'running',
          posting_ids: [ID(7), ID(8)],
          skipped: [{ postingId: ID(8), reason: 'EXTRACTION_FAILED' }],
          estimated_cost_cents: new Prisma.Decimal(30),
        }),
        activeRun({
          id: 'bulk-queued',
          posting_ids: [ID(9)],
          estimated_cost_cents: new Prisma.Decimal(10),
          queue_seq: 2,
        }),
        activeRun({
          id: 'card',
          lane: 'single',
          posting_ids: [ID(6)],
          estimated_cost_cents: new Prisma.Decimal('0.5'),
        }),
      ]);
      selections.resolve.mockResolvedValue(
        resolution({
          kind: 'filters',
          matchingJobs: 9,
          alreadyQueuedJobs: 1,
          unscorableJobs: 3,
          cap: 200,
          capped: true,
        }),
      );

      const estimate = await service.estimate(USER, {
        selection: { kind: 'filters', filters: {}, view: 'all' },
      });

      const [, , options] = selections.resolve.mock.calls[0] as [
        string,
        unknown,
        { pending: Set<string>; free: boolean },
      ];
      expect([...options.pending].sort()).toEqual([ID(6), ID(7), ID(9)].sort());
      expect(options.free).toBe(false);
      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        59.5,
        2,
        { reading: null },
      );
      expect(estimate).toEqual({
        selectionKind: 'filters',
        totalJobs: 2,
        selectedJobs: 2,
        matchingJobs: 9,
        alreadyQueuedJobs: 1,
        unscorableJobs: 3,
        cachedJobs: 1,
        uncachedJobs: 1,
        alreadyScoredJobs: 1,
        free: false,
        freeMatchUsed: true,
        freeMatchEligible: true,
        profileSectionsFilled: 5,
        maxJobs: 200,
        cap: 200,
        capped: true,
        estimatedCostCents: 2.5,
        balanceCents: 100,
        reservedCents: 40.5,
        availableCents: 59.5,
        sufficientBalance: true,
        affordableJobs: 2,
        queueAhead: { runs: 2, jobs: 2 },
      });
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('is free, at no cost, for an eligible user', async () => {
      userState.isFreeMatchUsed.mockResolvedValue(false);
      billing.getBalanceCents.mockResolvedValue(0);

      const estimate = await service.estimate(USER, { postingIds: [ID(1)] });

      expect(selections.resolve).toHaveBeenCalledWith(
        USER,
        { kind: 'ids', postingIds: [ID(1)] },
        expect.objectContaining({ free: true }),
      );
      expect(estimate).toMatchObject({
        free: true,
        estimatedCostCents: 0,
        sufficientBalance: true,
        affordableJobs: 2,
      });
      expect(billing.estimateRunCostCents).not.toHaveBeenCalled();
    });

    it('reports an insufficient available balance', async () => {
      billing.getBalanceCents.mockResolvedValue(2);
      billing.largestAffordablePrefix.mockReturnValue({
        jobs: 1,
        costCents: 1,
      });

      expect(
        await service.estimate(USER, { postingIds: [ID(1)] }),
      ).toMatchObject({
        sufficientBalance: false,
        availableCents: 2,
        affordableJobs: 1,
      });
    });

    it('prices the profile reading when a run would read the profile', async () => {
      pricing.readingEstimate.mockResolvedValue(READING_CALL);

      await service.estimate(USER, {
        selection: { kind: 'filters', filters: {}, view: 'all' },
      });

      expect(pricing.readingEstimate).toHaveBeenCalledWith(USER);
      expect(billing.estimateRunCostCents).toHaveBeenCalledWith(
        expect.any(Array),
        { reading: READING_CALL },
      );
      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        expect.any(Number),
        expect.any(Number),
        { reading: READING_CALL },
      );
    });

    it('reports an available balance of 0 when the paid runs hold more than the balance', async () => {
      billing.getBalanceCents.mockResolvedValue(2);
      userState.activeRuns.mockResolvedValue([
        activeRun({ estimated_cost_cents: new Prisma.Decimal(5) }),
      ]);

      expect(
        await service.estimate(USER, { postingIds: [ID(1)] }),
      ).toMatchObject({
        balanceCents: 2,
        reservedCents: 5,
        availableCents: 0,
        sufficientBalance: false,
      });
      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        0,
        expect.any(Number),
        { reading: null },
      );
    });

    it('recovers the runs whose worker died before reading anything, as a start does', async () => {
      await service.estimate(USER, { postingIds: [ID(1)] });

      expect(queue.recover).toHaveBeenCalledWith(USER);
      expect(queue.recover.mock.invocationCallOrder[0]).toBeLessThan(
        userState.activeRuns.mock.invocationCallOrder[0],
      );
      expect(queue.recover.mock.invocationCallOrder[0]).toBeLessThan(
        billing.getBalanceCents.mock.invocationCallOrder[0],
      );
    });

    it('passes the 404 of a selection with no posting in the feed through', async () => {
      selections.resolve.mockRejectedValue(jobNotFoundError());

      await expect(
        service.estimate(USER, { postingIds: [ID(1)] }),
      ).rejects.toBeInstanceOf(HttpException);
    });
  });

  describe('outdated (a refresh)', () => {
    beforeEach(() => {
      // Eligible for the free match, which a refresh never uses.
      userState.isFreeMatchUsed.mockResolvedValue(false);
      selections.resolve.mockResolvedValue(
        resolution({
          kind: 'outdated',
          freePostingIds: new Set([ID(1)]),
          cap: 200,
          json: { kind: 'outdated', reasons: ['scorer'] },
        }),
      );
    });

    it('estimates a paid run at the cache of any age, its scorer refreshes free, never the free match', async () => {
      const estimate = await service.estimate(USER, {
        selection: { kind: 'outdated', reasons: ['scorer'] },
      });

      const [, , options] = selections.resolve.mock.calls[0] as [
        string,
        unknown,
        { free: boolean },
      ];
      expect(options.free).toBe(false);
      expect(pricing.price).toHaveBeenCalledWith(
        resolution().states,
        undefined,
        { anyAge: true, freePostingIds: new Set([ID(1)]) },
      );
      expect(estimate).toMatchObject({
        selectionKind: 'outdated',
        free: false,
        freeMatchEligible: true,
        estimatedCostCents: 2.5,
      });
    });

    it('queues a refresh run that never touches the free match', async () => {
      await service.start(USER, {
        selection: { kind: 'outdated', reasons: ['scorer'] },
        maxCostCents: 0,
      });

      expect(queue.enqueue).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({
          origin: 'refresh',
          freeEligible: false,
          maxCostCents: 0,
          freePostingIds: new Set([ID(1)]),
          selection: { kind: 'outdated', reasons: ['scorer'] },
        }),
      );
    });

    it('refuses a refresh asked to run as the free match', async () => {
      const error = await service
        .start(USER, { selection: { kind: 'outdated' }, expectFree: true })
        .catch((caught: unknown) => caught);

      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'FREE_MATCH_UNAVAILABLE',
        message: 'A refresh never uses the free match.',
      });
      expect(queue.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('start', () => {
    it('recovers, resolves against the pending postings and queues a manual run (202)', async () => {
      userState.activeRuns.mockResolvedValue([
        activeRun({ posting_ids: [ID(2), ID(5)] }),
      ]);
      selections.resolve.mockResolvedValue(
        resolution({ alreadyQueuedJobs: 1, notFound: [ID(9)] }),
      );

      const dto = await service.start(USER, {
        postingIds: [ID(1), ID(2), ID(9)],
        maxCostCents: 3,
      });

      expect(queue.recover).toHaveBeenCalledWith(USER);
      expect(queue.recover.mock.invocationCallOrder[0]).toBeLessThan(
        selections.resolve.mock.invocationCallOrder[0],
      );
      expect(queue.enqueue).toHaveBeenCalledWith(USER, {
        origin: 'manual',
        states: resolution().states,
        notFound: [ID(9)],
        queuedIds: [ID(2)],
        alreadyQueued: 1,
        unscorable: 0,
        selection: resolution().json,
        freeEligible: false,
        expectFree: undefined,
        maxCostCents: 3,
        searchRunId: undefined,
        freePostingIds: new Set(),
      });
      expect(dto).toMatchObject({
        id: 'run-new',
        status: 'queued',
        queuePosition: 3,
        estimatedCostCents: 2.5,
        origin: 'manual',
        lane: 'bulk',
      });
    });

    it('answers 400 before any work unless exactly one of selection and postingIds is sent', async () => {
      await expect(service.start(USER, {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(queue.recover).not.toHaveBeenCalled();
    });

    it('refuses expectFree without the free match (409 FREE_MATCH_UNAVAILABLE), before resolving', async () => {
      const used = await service
        .start(USER, { postingIds: [ID(1)], expectFree: true })
        .catch((e: unknown) => e);
      userState.isFreeMatchUsed.mockResolvedValue(false);
      userState.countFilledSections.mockResolvedValue(1);
      const incomplete = await service
        .start(USER, { postingIds: [ID(1)], expectFree: true })
        .catch((e: unknown) => e);

      for (const [error, message] of [
        [used, 'The free match has already been used.'],
        [
          incomplete,
          'Fill at least 3 profile sections to unlock the free match.',
        ],
      ] as const) {
        expect((error as HttpException).getResponse()).toMatchObject({
          code: 'FREE_MATCH_UNAVAILABLE',
          message,
        });
      }
      expect(selections.resolve).not.toHaveBeenCalled();
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('offers the free match when eligible, capped at 25 by the resolver', async () => {
      userState.isFreeMatchUsed.mockResolvedValue(false);

      await service.start(USER, { selection: { kind: 'top', n: 100 } });

      expect(selections.resolve).toHaveBeenCalledWith(
        USER,
        { kind: 'top', n: 100 },
        expect.objectContaining({ free: true }),
      );
      expect(queue.enqueue).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({ freeEligible: true, queuedIds: [] }),
      );
    });
  });

  it('queues the free match of a search run as an auto run with expectFree', async () => {
    userState.isFreeMatchUsed.mockResolvedValue(false);

    await service.startFreeMatch(USER, [ID(1), ID(2)], 'search-1');

    expect(queue.enqueue).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        origin: 'auto',
        expectFree: true,
        freeEligible: true,
        searchRunId: 'search-1',
      }),
    );
  });

  it('scores a card through the queue and reports its run', async () => {
    queue.scoreCard.mockResolvedValue({
      run: runRow({ lane: 'single', origin: 'card' }),
      scoring: 'queued',
      queuePosition: 2,
    });

    expect(await service.scoreCard(USER, ID(1))).toMatchObject({
      postingId: ID(1),
      scoring: 'queued',
      run: { lane: 'single', origin: 'card', queuePosition: 2 },
    });
    expect(queue.recover).toHaveBeenCalledWith(USER);
  });

  describe('reads', () => {
    it('recovers before returning a run, scoped to the user, with its queue position', async () => {
      prisma.jobMatchRun.findFirst.mockResolvedValue(runRow({ queue_seq: 12 }));
      prisma.jobMatchRun.count.mockResolvedValue(4);

      const dto = await service.get(USER, 'run-new');

      expect(queue.recover).toHaveBeenCalledWith(USER);
      expect(prisma.jobMatchRun.findFirst).toHaveBeenCalledWith({
        where: { id: 'run-new', auth0_user_id: USER },
      });
      expect(prisma.jobMatchRun.count).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          lane: 'bulk',
          status: 'queued',
          queue_seq: { lte: 12 },
        },
      });
      expect(dto.queuePosition).toBe(4);
    });

    it('reads no position for a run that is not queued', async () => {
      prisma.jobMatchRun.findFirst.mockResolvedValue(
        runRow({ status: 'completed' }),
      );

      expect((await service.get(USER, 'run-new')).queuePosition).toBeNull();
      expect(prisma.jobMatchRun.count).not.toHaveBeenCalled();
    });

    it('returns 404 RUN_NOT_FOUND for an unknown or foreign run', async () => {
      const error = await service.get(USER, 'nope').catch((e: unknown) => e);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'RUN_NOT_FOUND',
      });
    });

    it('lists every active run, bulk lane first, running first, then in queue order', async () => {
      prisma.jobMatchRun.findMany.mockResolvedValue([
        runRow({ id: 'b-queued-2', queue_seq: 9 }),
        runRow({
          id: 's-running',
          lane: 'single',
          status: 'running',
          queue_seq: 3,
        }),
        runRow({ id: 'b-queued-1', queue_seq: 5 }),
        runRow({ id: 'b-running', status: 'running', queue_seq: 7 }),
        runRow({ id: 's-queued', lane: 'single', queue_seq: 4 }),
      ]);

      const active = await service.getActive(USER);

      expect(queue.recover).toHaveBeenCalledWith(USER);
      expect(active.runs.map((run) => [run.id, run.queuePosition])).toEqual([
        ['b-running', null],
        ['b-queued-1', 1],
        ['b-queued-2', 2],
        ['s-running', null],
        ['s-queued', 1],
      ]);
      expect(active.run?.id).toBe('b-running');
    });

    it('reports the running single run, else the first queued run, else null, as run', async () => {
      prisma.jobMatchRun.findMany.mockResolvedValueOnce([
        runRow({ id: 'b-queued', queue_seq: 2 }),
        runRow({ id: 's-running', lane: 'single', status: 'running' }),
      ]);
      expect((await service.getActive(USER)).run?.id).toBe('s-running');

      prisma.jobMatchRun.findMany.mockResolvedValueOnce([
        runRow({ id: 's-queued', lane: 'single', queue_seq: 1 }),
        runRow({ id: 'b-queued', queue_seq: 2 }),
      ]);
      expect((await service.getActive(USER)).run?.id).toBe('b-queued');

      prisma.jobMatchRun.findMany.mockResolvedValueOnce([]);
      expect(await service.getActive(USER)).toEqual({ run: null, runs: [] });
    });

    it('cancels through the queue', async () => {
      queue.cancel.mockResolvedValue(
        runRow({ status: 'cancelled', error: 'CANCELLED' }),
      );

      expect(await service.cancel(USER, 'run-new')).toMatchObject({
        status: 'cancelled',
        error: 'CANCELLED',
        queuePosition: null,
      });
      expect(queue.cancel).toHaveBeenCalledWith(USER, 'run-new');
    });
  });
});
