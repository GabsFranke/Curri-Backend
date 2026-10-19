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

/** Characters of the profile block every judge call of a run reads. */
const PROFILE_CHARS = 2_400;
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
    'freeScoresLeft' | 'countFilledSections' | 'activeRuns' | 'heldCents',
    jest.Mock
  >;
  let billing: Record<'getBalanceCents' | 'estimateWithPrefix', jest.Mock>;
  let pricing: { price: jest.Mock; profileChars: jest.Mock };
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
      freeScoresLeft: jest.fn().mockResolvedValue(0),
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
      // The estimate and the affordable prefix, each job priced once.
      estimateWithPrefix: jest.fn().mockReturnValue({
        costCents: 2.5,
        prefix: { jobs: 2, costCents: 2.5 },
      }),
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
      profileChars: jest.fn().mockResolvedValue(PROFILE_CHARS),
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
        { pending: Set<string>; freeLeft: number },
      ];
      expect([...options.pending].sort()).toEqual([ID(6), ID(7), ID(9)].sort());
      expect(options.freeLeft).toBe(0);
      expect(billing.estimateWithPrefix).toHaveBeenCalledTimes(1);
      expect(billing.estimateWithPrefix).toHaveBeenCalledWith(
        expect.any(Array),
        59.5,
        2,
        { profileChars: PROFILE_CHARS },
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
        freeScoresLeft: 0,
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

    it('is free, at no cost, while free scores are left, the resolver capping at them', async () => {
      userState.freeScoresLeft.mockResolvedValue(12);
      billing.getBalanceCents.mockResolvedValue(0);
      selections.resolve.mockResolvedValue(
        resolution({ cap: 12, capped: true, matchingJobs: 30 }),
      );

      const estimate = await service.estimate(USER, { postingIds: [ID(1)] });

      expect(selections.resolve).toHaveBeenCalledWith(
        USER,
        { kind: 'ids', postingIds: [ID(1)] },
        expect.objectContaining({ freeLeft: 12 }),
      );
      expect(estimate).toMatchObject({
        free: true,
        freeScoresLeft: 12,
        freeMatchUsed: false,
        estimatedCostCents: 0,
        sufficientBalance: true,
        affordableJobs: 2,
        cap: 12,
        maxJobs: 12,
        capped: true,
      });
      expect(billing.estimateWithPrefix).not.toHaveBeenCalled();
    });

    it('answers 422 PROFILE_EMPTY for a profile with no filled section, before resolving', async () => {
      userState.countFilledSections.mockResolvedValue(0);

      const error = await service
        .estimate(USER, { postingIds: [ID(1)] })
        .catch((e: unknown) => e);

      expect((error as HttpException).getStatus()).toBe(422);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'PROFILE_EMPTY',
      });
      expect(selections.resolve).not.toHaveBeenCalled();
    });

    it('reports an insufficient available balance', async () => {
      billing.getBalanceCents.mockResolvedValue(2);
      billing.estimateWithPrefix.mockReturnValue({
        costCents: 2.5,
        prefix: { jobs: 1, costCents: 1 },
      });

      expect(
        await service.estimate(USER, { postingIds: [ID(1)] }),
      ).toMatchObject({
        sufficientBalance: false,
        availableCents: 2,
        affordableJobs: 1,
      });
    });

    it('sizes the judge calls from the profile the user has now', async () => {
      await service.estimate(USER, {
        selection: { kind: 'filters', filters: {}, view: 'all' },
      });

      expect(pricing.profileChars).toHaveBeenCalledWith(USER);
      expect(billing.estimateWithPrefix).toHaveBeenCalledWith(
        expect.any(Array),
        expect.any(Number),
        expect.any(Number),
        { profileChars: PROFILE_CHARS },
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
      expect(billing.estimateWithPrefix).toHaveBeenCalledWith(
        expect.any(Array),
        0,
        expect.any(Number),
        { profileChars: PROFILE_CHARS },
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

  describe('outdated', () => {
    beforeEach(() => {
      selections.resolve.mockResolvedValue(
        resolution({
          kind: 'outdated',
          cap: 200,
          json: { kind: 'outdated', reasons: ['scorer'] },
        }),
      );
    });

    it('estimates a normal paid run over the outdated scores, with the judge priced', async () => {
      const estimate = await service.estimate(USER, {
        selection: { kind: 'outdated', reasons: ['scorer'] },
      });

      expect(selections.resolve).toHaveBeenCalledWith(
        USER,
        { kind: 'outdated', reasons: ['scorer'] },
        expect.objectContaining({ freeLeft: 0 }),
      );
      expect(pricing.price).toHaveBeenCalledWith(resolution().states);
      expect(billing.estimateWithPrefix).toHaveBeenCalledWith(
        expect.any(Array),
        expect.any(Number),
        expect.any(Number),
        { profileChars: PROFILE_CHARS },
      );
      expect(estimate).toMatchObject({
        selectionKind: 'outdated',
        free: false,
        estimatedCostCents: 2.5,
      });
    });

    it('queues a manual run the user agreed to pay for, never a refresh', async () => {
      await service.start(USER, {
        selection: { kind: 'outdated', reasons: ['scorer'] },
        maxCostCents: 3,
      });

      expect(queue.enqueue).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({
          origin: 'manual',
          freeLeft: 0,
          maxCostCents: 3,
          selection: { kind: 'outdated', reasons: ['scorer'] },
        }),
      );
    });

    it('uses the free scores like any other run while some are left', async () => {
      userState.freeScoresLeft.mockResolvedValue(25);

      const estimate = await service.estimate(USER, {
        selection: { kind: 'outdated' },
      });
      await service.start(USER, { selection: { kind: 'outdated' } });

      expect(estimate).toMatchObject({ free: true, estimatedCostCents: 0 });
      expect(queue.enqueue).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({ origin: 'manual', freeLeft: 25 }),
      );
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
        freeLeft: 0,
        expectFree: undefined,
        maxCostCents: 3,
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

    it('refuses expectFree with no free score left (409 FREE_MATCH_UNAVAILABLE), before resolving', async () => {
      const error = await service
        .start(USER, { postingIds: [ID(1)], expectFree: true })
        .catch((e: unknown) => e);

      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'FREE_MATCH_UNAVAILABLE',
        message: 'No free scores are left.',
      });
      expect(selections.resolve).not.toHaveBeenCalled();
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('answers 422 PROFILE_EMPTY for a profile with no filled section, free or paid, before resolving', async () => {
      userState.countFilledSections.mockResolvedValue(0);
      userState.freeScoresLeft.mockResolvedValue(25);

      const error = await service
        .start(USER, { postingIds: [ID(1)] })
        .catch((e: unknown) => e);

      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'PROFILE_EMPTY',
      });
      expect(selections.resolve).not.toHaveBeenCalled();
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('offers the free scores left, the resolver capping the selection at them', async () => {
      userState.freeScoresLeft.mockResolvedValue(9);
      userState.countFilledSections.mockResolvedValue(1);

      await service.start(USER, { selection: { kind: 'top', n: 100 } });

      expect(selections.resolve).toHaveBeenCalledWith(
        USER,
        { kind: 'top', n: 100 },
        expect.objectContaining({ freeLeft: 9 }),
      );
      expect(queue.enqueue).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({ freeLeft: 9, queuedIds: [] }),
      );
    });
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
