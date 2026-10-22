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

const FOUND_AT = new Date('2026-10-10T09:00:00Z');

const row = (
  id: string,
  description = LONG,
  relevanceRank: number | null = 0,
  descriptionComplete = true,
) => ({
  id: `state-${id}`,
  last_found_at: FOUND_AT,
  relevance_rank: relevanceRank,
  posting_id: id,
  custom_description: null,
  match_scored_at: null,
  posting: { id, description, description_complete: descriptionComplete },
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
  // 10 rows found, 1 too short to score.
  candidates: 9,
  inOtherRuns: 2,
  unscorable: 1,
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
    jobMatchRun: { findMany: jest.Mock };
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
      jobMatchRun: { findMany: jest.fn().mockResolvedValue([]) },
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

  /** The `readCandidates` the service handed to the queue. */
  async function candidateReader(): Promise<
    AutoEnqueueInput['readCandidates']
  > {
    await service.enqueueFor(searchRun());
    const [, input] = queue.enqueueAuto.mock.calls[0] as [
      string,
      AutoEnqueueInput,
    ];
    return input.readCandidates;
  }

  /** The pool reads of `user_job_states` answer `pages` in turn. */
  const poolReading = (...pages: Array<ReturnType<typeof row>[]>) => {
    let read = 0;
    prisma.userJobState.findMany.mockImplementation(() =>
      Promise.resolve(pages[read++] ?? []),
    );
  };

  /** The `where` of the `index`th page read through the pool. */
  const pageWhere = (index: number) =>
    (
      prisma.userJobState.findMany.mock.calls[index] as unknown as [
        Prisma.UserJobStateFindManyArgs,
      ]
    )[0].where;

  /**
   * A transaction whose `user_job_states` hold `rows` now: a read answers
   * those of its `posting_id` list, as posting ids alone or whole (a
   * `posting` select).
   */
  const txHolding = (...rows: Array<ReturnType<typeof row>>) => {
    const byId = new Map(rows.map((state) => [state.posting_id, state]));
    return {
      userJobState: {
        findMany: jest.fn((args: Prisma.UserJobStateFindManyArgs) => {
          const [, ids] = (
            args.where as { AND: [unknown, { posting_id: { in: string[] } }] }
          ).AND;
          const found = ids.posting_id.in.flatMap((id) => byId.get(id) ?? []);
          return Promise.resolve(
            args.select?.posting === true
              ? found
              : found.map((state) => ({ posting_id: state.posting_id })),
          );
        }),
      },
    };
  };

  /** The `index`th read of `tx`. */
  const txRead = (tx: ReturnType<typeof txHolding>, index: number) =>
    (
      tx.userJobState.findMany.mock.calls[index] as unknown as [
        Prisma.UserJobStateFindManyArgs,
      ]
    )[0];

  it("reads the run's unscored rows passing its filters (matchTiers ignored) by relevance through the pool, before the lock, with only what the rule reads", async () => {
    await service.enqueueFor(searchRun());

    const feed = buildFeedQuery(
      { remote: true, view: 'all', sort: 'relevance' },
      { userId: USER, now: new Date(), searchRunId: 'search-1' },
    );
    const [findArgs] = prisma.userJobState.findMany.mock
      .calls[0] as unknown as [Prisma.UserJobStateFindManyArgs];
    const base = findArgs.where as { AND: unknown[] };
    expect(base.AND).toHaveLength(2);
    expect((base.AND[0] as { auth0_user_id: string }).auth0_user_id).toBe(USER);
    expect(JSON.stringify(base.AND[0])).toContain('"is_remote":true');
    expect(JSON.stringify(base.AND[0])).not.toContain('match_tier');
    // The run's own jobs, not the newest run's: no run is read.
    expect((base.AND[0] as { AND: unknown[] }).AND[0]).toEqual({
      hidden_at: null,
      applied_at: null,
      last_run_id: 'search-1',
    });
    expect(Object.keys(feed.where)).toEqual(Object.keys(base.AND[0] as object));
    expect(base.AND[1]).toEqual({ match_scored_at: null });
    // The feed's relevance order, as "score the rest" resolves.
    expect(findArgs.orderBy).toEqual([
      { last_found_at: 'desc' },
      { relevance_rank: { sort: 'asc', nulls: 'last' } },
      { id: 'asc' },
    ]);
    expect(findArgs.take).toBe(200);
    expect(findArgs.skip).toBeUndefined();
    // No full posting: the description and whether it is complete.
    expect(findArgs.select).toEqual({
      id: true,
      last_found_at: true,
      relevance_rank: true,
      posting_id: true,
      custom_description: true,
      posting: { select: { description: true, description_complete: true } },
    });
    // Read before the lock: the queue takes it in `enqueueAuto`.
    expect(
      prisma.userJobState.findMany.mock.invocationCallOrder[0],
    ).toBeLessThan(queue.enqueueAuto.mock.invocationCallOrder[0]);
    expect(prisma.userJobState.count).not.toHaveBeenCalled();
  });

  it('pages the read by keyset: each page after the last row of the one before', async () => {
    const first = Array.from({ length: 200 }, (_, i) =>
      row(`p${i}`, LONG, i + 2),
    );
    poolReading(first, [row('late')]);

    await service.enqueueFor(searchRun());

    // So rows leaving the query meanwhile shift nothing.
    expect(prisma.userJobState.findMany).toHaveBeenCalledTimes(2);
    expect(pageWhere(1)).toEqual({
      AND: [
        pageWhere(0),
        {
          OR: [
            { last_found_at: { lt: FOUND_AT } },
            {
              AND: [
                { last_found_at: FOUND_AT },
                {
                  OR: [
                    { relevance_rank: { gt: 201 } },
                    { relevance_rank: null },
                    { relevance_rank: 201, id: { gt: 'state-p199' } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it('starts the next page after a last row with no rank among the unranked ones', async () => {
    poolReading(
      Array.from({ length: 200 }, (_, i) =>
        row(`p${i}`, LONG, i === 199 ? null : i),
      ),
      [],
    );

    await service.enqueueFor(searchRun());

    expect(pageWhere(1)).toEqual({
      AND: [
        pageWhere(0),
        {
          OR: [
            { last_found_at: { lt: FOUND_AT } },
            {
              AND: [
                { last_found_at: FOUND_AT },
                { relevance_rank: null, id: { gt: 'state-p199' } },
              ],
            },
          ],
        },
      ],
    });
  });

  it('counts every row under the lock: unscorable, pending (inOtherRuns) or kept up to take, reading whole and pricing only the kept', async () => {
    const first = [
      row('pending-1'),
      row('short', 'too short'),
      ...Array.from({ length: 198 }, (_, i) => row(`p${i}`, LONG, i + 2)),
    ];
    const second = [
      row('short-2', 'tiny'),
      // Only the source's excerpt, long as it is: never a candidate.
      row('excerpt', LONG, 300, false),
      row('late'),
    ];
    poolReading(first, second);
    const read = await candidateReader();
    const tx = txHolding(...first, ...second);

    const candidates = await read(
      tx as unknown as Prisma.TransactionClient,
      new Set(['pending-1', 'elsewhere']),
      3,
    );

    expect(candidates).toMatchObject({
      // 199 scorable on the first page, 1 on the second.
      candidates: 200,
      inOtherRuns: 1,
      unscorable: 3,
    });
    expect(candidates.jobs.map((job) => job.postingId)).toEqual([
      'p0',
      'p1',
      'p2',
    ]);
    expect(pricing.price).toHaveBeenCalledWith(
      [first[2], first[3], first[4]],
      tx,
    );
    // One light read of every row read before, then the kept ones whole.
    expect(tx.userJobState.findMany).toHaveBeenCalledTimes(2);
    const base = pageWhere(0);
    expect(txRead(tx, 0)).toEqual({
      where: {
        AND: [
          base,
          {
            posting_id: {
              in: [...first, ...second].map((state) => state.posting_id),
            },
          },
        ],
      },
      select: { posting_id: true },
    });
    expect(txRead(tx, 1)).toEqual({
      where: { AND: [base, { posting_id: { in: ['p0', 'p1', 'p2'] } }] },
      select: {
        posting_id: true,
        custom_description: true,
        match_scored_at: true,
        posting: true,
      },
    });
  });

  it('counts nowhere, and never queues, a row scored or hidden between the read and the lock', async () => {
    // The default read: a, b, short, c. Then a was scored (its run ended).
    const read = await candidateReader();
    const tx = txHolding(row('b'), row('short', 'too short'), row('c'));

    const candidates = await read(
      tx as unknown as Prisma.TransactionClient,
      new Set(),
      201,
    );

    expect(candidates).toMatchObject({
      candidates: 2,
      inOtherRuns: 0,
      unscorable: 1,
    });
    expect(candidates.jobs.map((job) => job.postingId)).toEqual(['b', 'c']);
  });

  it('checks the kept rows again under the lock: one no longer scorable counts as unscorable, not priced', async () => {
    const read = await candidateReader();
    // The full description pasted for excerpt a was removed since the read.
    const tx = txHolding(
      row('a', LONG, 0, false),
      row('b'),
      row('short', 'too short'),
      row('c'),
    );

    const candidates = await read(
      tx as unknown as Prisma.TransactionClient,
      new Set(['c']),
      201,
    );

    expect(candidates).toMatchObject({
      candidates: 2,
      inOtherRuns: 1,
      unscorable: 2,
    });
    expect(candidates.jobs.map((job) => job.postingId)).toEqual(['b']);
  });

  it('reads nothing whole when every candidate is pending, and nothing at all for a run with no rows', async () => {
    const read = await candidateReader();
    const tx = txHolding(
      row('a'),
      row('b'),
      row('short', 'too short'),
      row('c'),
    );

    const pending = await read(
      tx as unknown as Prisma.TransactionClient,
      new Set(['a', 'b', 'c']),
      201,
    );

    expect(pending).toMatchObject({
      candidates: 3,
      inOtherRuns: 3,
      unscorable: 1,
      jobs: [],
    });
    expect(tx.userJobState.findMany).toHaveBeenCalledTimes(1);

    queue.enqueueAuto.mockClear();
    poolReading([]);
    const empty = txHolding();
    const none = await (
      await candidateReader()
    )(empty as unknown as Prisma.TransactionClient, new Set(), 201);
    expect(none).toMatchObject({ candidates: 0, unscorable: 0, jobs: [] });
    expect(empty.userJobState.findMany).not.toHaveBeenCalled();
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
    expect(outcome).toEqual({
      status: 'queued',
      skipReason: null,
      matchRunId: 'auto-run',
      limitCents: 120,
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

  it('skips a user with no filled profile section, reading nothing else', async () => {
    userState.countFilledSections.mockResolvedValue(0);

    const outcome = await service.enqueueFor(searchRun());

    expect(outcome).toMatchObject({
      status: 'skipped',
      skipReason: 'profile_incomplete',
      limitCents: 150,
      candidates: 0,
      remainingSelection: null,
    });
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

  it('recovers the outcome of a lapsed run from the auto run it queued, counted as all there is, else not_started', async () => {
    prisma.jobMatchRun.findMany.mockResolvedValueOnce([
      // The automatic free match an older run queued is not its auto-score run.
      {
        id: 'old-free-match',
        total: 25,
        estimated_cost_cents: null,
        free: true,
        selection: { kind: 'ids', postingIds: [] },
      },
      {
        id: 'auto-run',
        total: 12,
        estimated_cost_cents: null,
        free: true,
        selection: { kind: 'auto', searchRunId: 'search-1', filters: {} },
      },
    ]);

    const recovered = await recoveredAutoScore(
      prisma as unknown as PrismaService,
      searchRun(),
    );
    expect(recovered).toMatchObject({
      status: 'queued',
      matchRunId: 'auto-run',
      candidates: 12,
      inOtherRuns: 0,
      queued: 12,
      leftUnscored: 0,
      estimatedCostCents: 0,
      limitCents: 150,
      remainingSelection: {
        kind: 'top',
        n: 200,
        filters: { remote: true },
        view: 'all',
      },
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
