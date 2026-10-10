import type { JobSearchRun, Prisma } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import type { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import { buildFeedQuery } from '../feed/feed-query.builder';
import type { JobsUserStateService } from '../jobs-user-state.service';
import {
  AutoScoreService,
  notStartedAutoScore,
  recoveredAutoScore,
} from './auto-score.service';
import type { MatchPricingService } from './match-pricing.service';
import type {
  AutoEnqueueDecision,
  AutoEnqueueInput,
  MatchQueueService,
} from './match-queue.service';

const USER = 'auth0|auto-score';
const LONG =
  'Build and ship product features with React and TypeScript. '.repeat(3);

const row = (id: string, description = LONG) => ({
  posting_id: id,
  custom_description: null,
  match_scored_at: null,
  posting: { id, description },
});

const searchRun = (overrides: Partial<JobSearchRun> = {}) =>
  ({
    id: 'search-1',
    auth0_user_id: USER,
    filters: { remote: true, matchTiers: ['strong'] },
    auto_score: true,
    auto_score_limit_cents: 150,
    ...overrides,
  }) as JobSearchRun;

const decision = (
  overrides: Partial<AutoEnqueueDecision> = {},
): AutoEnqueueDecision => ({
  run: { id: 'auto-run' } as AutoEnqueueDecision['run'],
  skipReason: null,
  limitCents: 120,
  inOtherRuns: 2,
  queued: 3,
  stoppedBy: 'cost_limit',
  estimatedCostCents: 118.5,
  requiredCents: null,
  balanceCents: 400,
  availableCents: 380,
  ...overrides,
});

describe('AutoScoreService', () => {
  let prisma: {
    userJobState: { count: jest.Mock; findMany: jest.Mock };
    jobSearchRun: { updateMany: jest.Mock };
    jobMatchRun: { findFirst: jest.Mock };
    $queryRaw: jest.Mock;
  };
  let userState: Record<'countFilledSections' | 'activeRuns', jest.Mock>;
  let pricing: { price: jest.Mock };
  let queue: { enqueueAuto: jest.Mock };
  let logger: Record<'log' | 'warn' | 'error', jest.Mock>;
  let service: AutoScoreService;

  beforeEach(() => {
    prisma = {
      userJobState: {
        count: jest.fn().mockResolvedValue(10),
        findMany: jest
          .fn()
          .mockResolvedValue([
            row('a'),
            row('b'),
            row('short', 'too short'),
            row('c'),
          ]),
      },
      jobSearchRun: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      jobMatchRun: { findFirst: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    userState = {
      countFilledSections: jest.fn().mockResolvedValue(3),
      activeRuns: jest.fn().mockResolvedValue([
        {
          status: 'queued',
          posting_ids: ['free-1', 'free-2'],
          skipped: [],
        },
      ]),
    };
    pricing = {
      price: jest.fn((states: Array<{ posting_id: string }>) =>
        Promise.resolve(
          states.map((state) => ({
            postingId: state.posting_id,
            listing: {},
            cached: false,
          })),
        ),
      ),
    };
    queue = { enqueueAuto: jest.fn().mockResolvedValue(decision()) };
    logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    service = new AutoScoreService(
      prisma as unknown as PrismaService,
      userState as unknown as JobsUserStateService,
      new FeedWhereResolver(
        prisma as unknown as PrismaService,
        { rateFor: jest.fn() } as unknown as ExchangeRatesService,
      ),
      pricing as unknown as MatchPricingService,
      queue as unknown as MatchQueueService,
      logger as unknown as LoggerService,
    );
  });

  it("selects the run's unscored rows passing its filters (matchTiers ignored) by relevance, leaving pending ones out", async () => {
    await service.enqueueFor(searchRun());

    const feed = buildFeedQuery(
      { remote: true, view: 'all', sort: 'relevance' },
      { userId: USER, now: new Date() },
    );
    const [countArgs] = prisma.userJobState.count.mock.calls[0] as [
      { where: Prisma.UserJobStateWhereInput },
    ];
    const base = countArgs.where as { AND: unknown[] };
    expect(base.AND).toHaveLength(3);
    expect((base.AND[0] as { auth0_user_id: string }).auth0_user_id).toBe(USER);
    expect(JSON.stringify(base.AND[0])).toContain('"is_remote":true');
    expect(JSON.stringify(base.AND[0])).not.toContain('match_tier');
    expect(Object.keys(feed.where)).toEqual(Object.keys(base.AND[0] as object));
    expect(base.AND.slice(1)).toEqual([
      { last_run_id: 'search-1' },
      { match_scored_at: null },
    ]);
    const [findArgs] = prisma.userJobState.findMany.mock.calls[0] as [
      Prisma.UserJobStateFindManyArgs,
    ];
    expect(findArgs.where).toEqual({
      AND: [base, { posting_id: { notIn: ['free-1', 'free-2'] } }],
    });
    expect(findArgs.orderBy).toEqual([
      { relevance_rank: { sort: 'asc', nulls: 'last' } },
      { id: 'asc' },
    ]);
    expect(findArgs.take).toBe(210);
  });

  it('hands the scorable candidates to the queue and adds the counts up', async () => {
    const outcome = await service.enqueueFor(searchRun());

    const [user, input] = queue.enqueueAuto.mock.calls[0] as [
      string,
      AutoEnqueueInput,
    ];
    expect(user).toBe(USER);
    expect(input).toMatchObject({
      searchRunId: 'search-1',
      limitAtStartCents: 150,
      selection: {
        kind: 'auto',
        searchRunId: 'search-1',
        filters: { remote: true },
      },
    });
    expect(input.jobs.map((job) => job.postingId)).toEqual(['a', 'b', 'c']);
    expect(outcome).toEqual({
      status: 'queued',
      skipReason: null,
      matchRunId: 'auto-run',
      limitCents: 120,
      // 10 found, 1 too short to score.
      candidates: 9,
      inOtherRuns: 2,
      unscorable: 1,
      queued: 3,
      leftUnscored: 4,
      stoppedBy: 'cost_limit',
      estimatedCostCents: 118.5,
      requiredCents: null,
      balanceCents: 400,
      availableCents: 380,
      remainingSelection: {
        kind: 'top',
        n: 4,
        filters: { remote: true },
        view: 'all',
      },
    });
    expect(outcome.candidates).toBe(
      outcome.inOtherRuns + outcome.queued + outcome.leftUnscored,
    );
    // Stored at once, by id.
    expect(prisma.jobSearchRun.updateMany).toHaveBeenCalledWith({
      where: { id: 'search-1' },
      data: {
        auto_score_outcome: expect.objectContaining({ status: 'queued' }),
      },
    });
  });

  it('counts the pending candidates in the transaction of the queue', async () => {
    await service.enqueueFor(searchRun());
    const [, input] = queue.enqueueAuto.mock.calls[0] as [
      string,
      AutoEnqueueInput,
    ];
    const tx = { userJobState: { count: jest.fn().mockResolvedValue(7) } };

    expect(
      await input.countPending(tx as unknown as Prisma.TransactionClient, [
        'x',
      ]),
    ).toBe(7);
    const [{ where }] = tx.userJobState.count.mock.calls[0] as [
      { where: { AND: unknown[] } },
    ];
    expect(where.AND[1]).toEqual({ posting_id: { in: ['x'] } });
  });

  it('skips a user with fewer than 3 profile sections, reading nothing else', async () => {
    userState.countFilledSections.mockResolvedValue(2);

    const outcome = await service.enqueueFor(searchRun());

    expect(outcome).toMatchObject({
      status: 'skipped',
      skipReason: 'profile_incomplete',
      limitCents: 150,
      candidates: 0,
      remainingSelection: null,
    });
    expect(prisma.userJobState.count).not.toHaveBeenCalled();
    expect(queue.enqueueAuto).not.toHaveBeenCalled();
  });

  it.each([
    ['disabled', null],
    ['no_candidates', null],
    ['insufficient_balance', 7],
    ['queue_full', 7],
  ] as const)(
    'reports a %s skip, offering the rest only when it can be scored',
    async (skipReason, n) => {
      queue.enqueueAuto.mockResolvedValue(
        decision({
          run: null,
          skipReason,
          queued: 0,
          inOtherRuns: skipReason === 'no_candidates' ? 9 : 2,
          stoppedBy: null,
          estimatedCostCents: 0,
        }),
      );

      const outcome = await service.enqueueFor(searchRun());

      expect(outcome).toMatchObject({
        status: 'skipped',
        skipReason,
        matchRunId: null,
      });
      expect(outcome.remainingSelection?.n ?? null).toBe(n);
    },
  );

  it('answers not_started on an unexpected error, without throwing', async () => {
    queue.enqueueAuto.mockRejectedValue(new Error('deadlock'));

    const outcome = await service.enqueueFor(searchRun());

    expect(outcome).toEqual(notStartedAutoScore(searchRun()));
    expect(outcome.remainingSelection).toEqual({
      kind: 'top',
      n: 200,
      filters: { remote: true },
      view: 'all',
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('auto-score could not start: deadlock'),
      expect.any(String),
    );
  });

  it('still returns the outcome when storing it early fails', async () => {
    prisma.jobSearchRun.updateMany.mockRejectedValue(new Error('lost'));

    expect((await service.enqueueFor(searchRun())).status).toBe('queued');
    expect(logger.warn).toHaveBeenCalled();
  });

  it('recovers the outcome of a lapsed run from the auto run it queued, else not_started', async () => {
    prisma.jobMatchRun.findFirst.mockResolvedValueOnce({
      id: 'auto-run',
      total: 12,
      estimated_cost_cents: null,
    });

    expect(
      await recoveredAutoScore(prisma as unknown as PrismaService, searchRun()),
    ).toMatchObject({
      status: 'queued',
      matchRunId: 'auto-run',
      queued: 12,
      estimatedCostCents: 0,
      limitCents: 150,
    });
    expect(
      (
        await recoveredAutoScore(
          prisma as unknown as PrismaService,
          searchRun({ auto_score_limit_cents: null }),
        )
      ).status,
    ).toBe('not_started');
  });
});
