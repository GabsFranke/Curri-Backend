import { HttpException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import { buildFeedQuery, FEED_SORT_ORDERS } from '../feed/feed-query.builder';
import {
  ScoreSelectionResolver,
  selectionFeedQuery,
} from './score-selection.resolver';

const USER = 'auth0|selections';
const NOW = new Date('2026-10-10T12:00:00.000Z');
const LONG =
  'Build and ship product features with React and TypeScript. '.repeat(3);

const row = (id: string, overrides: Record<string, unknown> = {}) => ({
  posting_id: id,
  custom_description: null,
  match_scored_at: null,
  posting: { id, description: LONG, title: `Job ${id}`, company: 'Acme' },
  ...overrides,
});

describe('ScoreSelectionResolver', () => {
  let prisma: {
    userJobState: { findMany: jest.Mock; count: jest.Mock };
    $queryRaw: jest.Mock;
  };
  let resolver: ScoreSelectionResolver;

  beforeEach(() => {
    prisma = {
      userJobState: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const rates = { rateFor: jest.fn().mockResolvedValue(1) };
    resolver = new ScoreSelectionResolver(
      prisma as unknown as PrismaService,
      new FeedWhereResolver(
        prisma as unknown as PrismaService,
        rates as unknown as ExchangeRatesService,
      ),
    );
  });

  describe('ids', () => {
    it('keeps request order, collapses duplicates and skips ids not in the feed', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        row('b'),
        row('a', { match_scored_at: NOW }),
        row('c', { posting: { id: 'c', description: 'too short' } }),
      ]);

      const resolved = await resolver.resolve(
        USER,
        { kind: 'ids', postingIds: ['c', 'a', 'x', 'a', 'b'] },
        { pending: new Set(['b']), free: false },
      );

      expect(prisma.userJobState.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id: USER,
            posting_id: { in: ['c', 'a', 'x', 'b'] },
          },
        }),
      );
      expect(resolved.states.map((state) => state.posting_id)).toEqual([
        'c',
        'a',
      ]);
      expect(resolved).toMatchObject({
        kind: 'ids',
        notFound: ['x'],
        matchingJobs: 3,
        alreadyQueuedJobs: 1,
        // Kept: it is skipped at no cost when the run reaches it.
        unscorableJobs: 1,
        cap: 50,
        capped: false,
        json: { kind: 'ids', postingIds: ['c', 'a', 'x', 'b'] },
      });
    });

    it('caps a free selection at 25 without trimming it', async () => {
      const ids = Array.from({ length: 30 }, (_, index) => `p${index}`);
      prisma.userJobState.findMany.mockResolvedValue(ids.map((id) => row(id)));

      const resolved = await resolver.resolve(
        USER,
        { kind: 'ids', postingIds: ids },
        { pending: new Set(), free: true },
      );

      expect(resolved.states).toHaveLength(30);
      expect(resolved).toMatchObject({ cap: 25, capped: true });
    });

    it('answers 404 JOB_NOT_FOUND when no id is in the feed', async () => {
      const error = await resolver
        .resolve(
          USER,
          { kind: 'ids', postingIds: ['x'] },
          { pending: new Set(), free: false },
        )
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'JOB_NOT_FOUND',
      });
    });
  });

  describe('filters and top', () => {
    it('reads the unscored rows of the feed query by relevance, leaving pending ones out', async () => {
      prisma.userJobState.count
        .mockResolvedValueOnce(9) // matching
        .mockResolvedValueOnce(2); // of them pending
      prisma.userJobState.findMany.mockResolvedValue([
        row('a'),
        row('b', { posting: { id: 'b', description: 'short' } }),
        row('c', { custom_description: LONG, posting: { description: '' } }),
      ]);
      const filters = {
        remote: true,
        matchTiers: ['strong' as const],
        keywordExcludes: ['senior'],
      };

      const resolved = await resolver.resolve(
        USER,
        { kind: 'filters', filters, view: 'saved' },
        { pending: new Set(['p', 'q']), free: false, now: NOW },
      );

      const feed = buildFeedQuery(
        { remote: true, keywordExcludes: ['senior'], view: 'saved' },
        { userId: USER, now: NOW, termMatchIds: [] },
      );
      const base = { AND: [feed.where, { match_scored_at: null }] };
      expect(prisma.userJobState.count.mock.calls).toEqual([
        [{ where: base }],
        [{ where: { AND: [base, { posting_id: { in: ['p', 'q'] } }] } }],
      ]);
      const [args] = prisma.userJobState.findMany.mock.calls[0] as [
        Prisma.UserJobStateFindManyArgs,
      ];
      expect(args.where).toEqual({
        AND: [base, { posting_id: { notIn: ['p', 'q'] } }],
      });
      expect(args.orderBy).toEqual(FEED_SORT_ORDERS.relevance());
      expect(args.take).toBe(210);
      // matchTiers never reaches the query.
      expect(JSON.stringify(args.where)).not.toContain('match_tier');
      expect(resolved.states.map((state) => state.posting_id)).toEqual([
        'a',
        'c',
      ]);
      expect(resolved).toMatchObject({
        kind: 'filters',
        matchingJobs: 9,
        alreadyQueuedJobs: 2,
        unscorableJobs: 1,
        cap: 200,
        // 9 - 2 - 1 = 6 selectable, 2 read.
        capped: true,
        json: {
          kind: 'filters',
          view: 'saved',
          filters: {
            remote: true,
            matchTiers: ['strong'],
            keywordExcludes: ['senior'],
          },
        },
      });
    });

    it('takes at most n, and 25 when free, skipping unscorable rows on the way', async () => {
      const rows = [
        row('a'),
        row('short', { posting: { id: 'short', description: 'x' } }),
        row('b'),
        row('c'),
      ];
      prisma.userJobState.findMany.mockResolvedValue(rows);
      prisma.userJobState.count.mockResolvedValue(4);

      const top = await resolver.resolve(
        USER,
        { kind: 'top', n: 2 },
        { pending: new Set(), free: false },
      );

      expect(top.states.map((state) => state.posting_id)).toEqual(['a', 'b']);
      expect(top).toMatchObject({
        unscorableJobs: 1,
        capped: true,
        json: { kind: 'top', n: 2, view: 'all', filters: {} },
      });
      expect(prisma.userJobState.findMany.mock.calls[0][0].take).toBe(12);
      // No pending posting: no count of them, no notIn.
      expect(prisma.userJobState.count).toHaveBeenCalledTimes(1);

      prisma.userJobState.findMany.mockClear();
      const free = await resolver.resolve(
        USER,
        { kind: 'top', n: 200 },
        { pending: new Set(), free: true },
      );
      expect(free.cap).toBe(25);
      expect(prisma.userJobState.findMany.mock.calls[0][0].take).toBe(35);
    });

    it('is not capped when every selectable row was taken', async () => {
      prisma.userJobState.findMany.mockResolvedValue([row('a'), row('b')]);
      prisma.userJobState.count.mockResolvedValue(2);

      const resolved = await resolver.resolve(
        USER,
        { kind: 'top', n: 5 },
        { pending: new Set(), free: false },
      );

      expect(resolved).toMatchObject({ capped: false, matchingJobs: 2 });
    });
  });

  it('builds the selection feed query without matchTiers, by relevance', () => {
    expect(
      selectionFeedQuery({ matchTiers: ['weak'], remote: false }, undefined),
    ).toEqual({ remote: false, view: 'all', sort: 'relevance' });
    expect(selectionFeedQuery(undefined, 'hidden')).toEqual({
      view: 'hidden',
      sort: 'relevance',
    });
  });
});
