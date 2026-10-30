import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import {
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
} from '../../shared/matching/match-judge.reply';
import type { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import { EXCERPT_ONLY_WHERE } from '../core/custom-description.util';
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

const posting = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  description: LONG,
  description_complete: true,
  title: `Job ${id}`,
  company: 'Acme',
  content_hash: `hash-${id}`,
  ...overrides,
});

const row = (id: string, overrides: Record<string, unknown> = {}) => ({
  posting_id: id,
  custom_description: null,
  match_scored_at: null,
  posting: posting(id),
  ...overrides,
});

/** A posting with only the source's excerpt (Careerjet). */
const excerpt = (id: string, overrides: Record<string, unknown> = {}) =>
  row(id, {
    posting: posting(id, { description_complete: false }),
    ...overrides,
  });

describe('ScoreSelectionResolver', () => {
  let prisma: {
    userJobState: { findMany: jest.Mock; count: jest.Mock };
    jobPosting: { findMany: jest.Mock };
    jobSearchRun: { findFirst: jest.Mock };
    $queryRaw: jest.Mock;
  };
  /** The postings `jobPosting.findMany` reads in full, by id. */
  let fullPostings: Map<string, unknown>;
  let resolver: ScoreSelectionResolver;

  beforeEach(() => {
    fullPostings = new Map();
    prisma = {
      userJobState: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      jobPosting: {
        findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
          Promise.resolve(
            where.id.in.map((id) => fullPostings.get(id) ?? posting(id)),
          ),
        ),
      },
      // A user who never searched: view `all` is every row.
      jobSearchRun: { findFirst: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const rates = { rateFor: jest.fn().mockResolvedValue(1) };
    resolver = new ScoreSelectionResolver(
      prisma as unknown as PrismaService,
      new FeedWhereResolver(
        prisma as unknown as PrismaService,
        rates as unknown as ExchangeRatesService,
      ),
      {
        compute: jest.fn().mockResolvedValue('fp-now'),
      } as unknown as ProfileFingerprintService,
    );
  });

  describe('ids', () => {
    it('keeps request order, collapses duplicates and skips ids not in the feed', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        row('b'),
        row('a', { match_scored_at: NOW }),
        row('c', { posting: posting('c', { description: 'too short' }) }),
      ]);

      const resolved = await resolver.resolve(
        USER,
        { kind: 'ids', postingIds: ['c', 'a', 'x', 'a', 'b'] },
        { pending: new Set(['b']), freeLeft: 0 },
      );

      expect(prisma.userJobState.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id: USER,
            posting_id: { in: ['c', 'a', 'x', 'b'] },
          },
        }),
      );
      expect(resolved.states.map((state) => state.posting_id)).toEqual(['a']);
      expect(resolved).toMatchObject({
        kind: 'ids',
        notFound: ['x'],
        matchingJobs: 3,
        alreadyQueuedJobs: 1,
        // Left out: too short to score.
        unscorableJobs: 1,
        cap: 50,
        capped: false,
        json: { kind: 'ids', postingIds: ['c', 'a', 'x', 'b'] },
      });
    });

    it('takes the first ids up to the free scores left when the run would be free', async () => {
      const ids = Array.from({ length: 30 }, (_, index) => `p${index}`);
      prisma.userJobState.findMany.mockResolvedValue(ids.map((id) => row(id)));

      const resolved = await resolver.resolve(
        USER,
        { kind: 'ids', postingIds: ids },
        { pending: new Set(), freeLeft: 7 },
      );

      expect(resolved.states.map((state) => state.posting_id)).toEqual(
        ids.slice(0, 7),
      );
      expect(resolved).toMatchObject({
        cap: 7,
        capped: true,
        matchingJobs: 30,
      });

      const allFree = await resolver.resolve(
        USER,
        { kind: 'ids', postingIds: ids.slice(0, 5) },
        { pending: new Set(), freeLeft: 25 },
      );
      expect(allFree.states).toHaveLength(5);
      expect(allFree).toMatchObject({ cap: 25, capped: false });
    });

    it('leaves out an excerpt with no pasted description, and keeps one with a paste', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        excerpt('careerjet'),
        excerpt('pasted', { custom_description: LONG }),
        excerpt('queued'),
      ]);

      const resolved = await resolver.resolve(
        USER,
        { kind: 'ids', postingIds: ['careerjet', 'pasted', 'queued'] },
        { pending: new Set(['queued']), freeLeft: 0 },
      );

      expect(resolved.states.map((state) => state.posting_id)).toEqual([
        'pasted',
      ]);
      expect(resolved).toMatchObject({
        matchingJobs: 3,
        alreadyQueuedJobs: 1,
        unscorableJobs: 1,
      });
    });

    it('resolves to nothing to score when every id found is an excerpt (the start refuses it)', async () => {
      prisma.userJobState.findMany.mockResolvedValue([excerpt('a')]);

      const resolved = await resolver.resolve(
        USER,
        { kind: 'ids', postingIds: ['a', 'gone'] },
        { pending: new Set(), freeLeft: 0 },
      );

      expect(resolved.states).toEqual([]);
      expect(resolved).toMatchObject({
        notFound: ['gone'],
        unscorableJobs: 1,
        alreadyQueuedJobs: 0,
      });
    });

    it('answers 404 JOB_NOT_FOUND when no id is in the feed', async () => {
      const error = await resolver
        .resolve(
          USER,
          { kind: 'ids', postingIds: ['x'] },
          { pending: new Set(), freeLeft: 0 },
        )
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'JOB_NOT_FOUND',
      });
    });
  });

  describe('outdated', () => {
    /** A score of the current judge. */
    const current = {
      version: MATCH_SCORE_VERSION,
      model: 'fast-model',
      overall: 75,
      requirements: [
        { text: 'React', kind: 'must', met: true, evidence: 'Built in React' },
      ],
      experience: null,
      role: null,
      summary: 'A plausible fit.',
    };
    /** A scored row of the feed, its content unchanged unless overridden. */
    const scored = (id: string, overrides: Record<string, unknown> = {}) =>
      row(id, {
        match_scored_at: NOW,
        match_score: current,
        match_profile_fingerprint: 'fp-now',
        match_content_hash: `hash-${id}`,
        match_scorer_version: MATCH_SCORER_VERSION,
        ...overrides,
      });
    const oldFormat = { overall: 70, fitInsight: 'Fit.' };

    beforeEach(() => {
      prisma.userJobState.findMany.mockResolvedValue([
        scored('p-profile', { match_profile_fingerprint: 'fp-old' }),
        scored('p-fresh'),
        scored('p-scorer', {
          match_score: oldFormat,
          match_scorer_version: null,
        }),
        scored('p-description', { match_content_hash: 'hash-before' }),
        scored('p-pending', { match_scorer_version: 0 }),
        scored('p-excerpt', {
          match_profile_fingerprint: 'fp-old',
          posting: {
            ...posting('p-excerpt'),
            description_complete: false,
          },
        }),
      ]);
    });

    it('selects the scored rows outdated for the profile or the scorer, by relevance, never a changed description', async () => {
      const resolved = await resolver.resolve(
        USER,
        { kind: 'outdated' },
        { pending: new Set(['p-pending']), freeLeft: 0, now: NOW },
      );

      expect(resolved.states.map((state) => state.posting_id)).toEqual([
        'p-profile',
        'p-scorer',
      ]);
      expect(resolved).toMatchObject({
        kind: 'outdated',
        notFound: [],
        matchingJobs: 4,
        alreadyQueuedJobs: 1,
        unscorableJobs: 1,
        cap: 200,
        capped: false,
        json: {
          kind: 'outdated',
          reasons: ['profile', 'scorer'],
          view: 'all',
          filters: {},
        },
      });
      const [args] = prisma.userJobState.findMany.mock.calls[0] as [
        {
          where: unknown;
          orderBy: unknown;
          select: Record<string, unknown>;
        },
      ];
      // Without filters and view: the scored rows of view `all` as the
      // feed shows them (its own rules, such as the posted window).
      const feed = buildFeedQuery(
        { view: 'all', sort: 'relevance' },
        { userId: USER, now: NOW },
      );
      expect(args.where).toEqual({
        AND: [
          feed.where,
          {
            match_scored_at: { not: null },
            NOT: { match_score: { equals: Prisma.DbNull } },
          },
        ],
      });
      expect(args.orderBy).toEqual(FEED_SORT_ORDERS.relevance());
      // No description for the up to 2000 rows read.
      expect(args.select).toEqual({
        posting_id: true,
        custom_description: true,
        match_scored_at: true,
        match_score: true,
        match_profile_fingerprint: true,
        match_content_hash: true,
        match_scorer_version: true,
        posting: {
          select: {
            title: true,
            company: true,
            content_hash: true,
            source: true,
            external_id: true,
            description_complete: true,
          },
        },
      });
      // Only the postings taken are read in full.
      expect(prisma.jobPosting.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['p-profile', 'p-scorer'] } },
      });
      expect(resolved.states[0].posting).toEqual(posting('p-profile'));
    });

    it('selects the scored rows of the feed query for the filters and the view, matchTiers included', async () => {
      const filters = {
        remote: true,
        matchTiers: ['strong' as const, 'moderate' as const],
        keywordExcludes: ['senior'],
      };

      const resolved = await resolver.resolve(
        USER,
        { kind: 'outdated', filters, view: 'saved' },
        { pending: new Set(['p-pending']), freeLeft: 0, now: NOW },
      );

      const feed = buildFeedQuery(
        { ...filters, view: 'saved', sort: 'relevance' },
        { userId: USER, now: NOW, termMatchIds: [] },
      );
      const [args] = prisma.userJobState.findMany.mock.calls[0] as [
        Prisma.UserJobStateFindManyArgs,
      ];
      expect(args.where).toEqual({
        AND: [
          feed.where,
          {
            match_scored_at: { not: null },
            NOT: { match_score: { equals: Prisma.DbNull } },
          },
        ],
      });
      // The rows are scored: the tier filter applies.
      expect(JSON.stringify(args.where)).toContain('match_tier');
      expect(JSON.stringify(args.where)).toContain('saved_at');
      // The outdated ones among the rows the query returns.
      expect(resolved).toMatchObject({
        matchingJobs: 4,
        json: {
          kind: 'outdated',
          reasons: ['profile', 'scorer'],
          view: 'saved',
          filters: {
            remote: true,
            matchTiers: ['strong', 'moderate'],
            keywordExcludes: ['senior'],
          },
        },
      });
    });

    it('counts a posting whose description is too short as unscorable', async () => {
      fullPostings.set(
        'p-profile',
        posting('p-profile', { description: 'Too short.' }),
      );

      const resolved = await resolver.resolve(
        USER,
        { kind: 'outdated', reasons: ['profile'] },
        { pending: new Set(), freeLeft: 0, now: NOW },
      );

      expect(resolved.states).toEqual([]);
      expect(resolved.unscorableJobs).toBe(2);
    });

    it('keeps only the reasons asked for', async () => {
      const scorer = await resolver.resolve(
        USER,
        { kind: 'outdated', reasons: ['scorer'] },
        { pending: new Set(), freeLeft: 0, now: NOW },
      );
      const profile = await resolver.resolve(
        USER,
        { kind: 'outdated', reasons: ['profile'] },
        { pending: new Set(), freeLeft: 0, now: NOW },
      );

      expect(scorer.states.map((state) => state.posting_id)).toEqual([
        'p-scorer',
        'p-pending',
      ]);
      expect(scorer.json).toEqual({
        kind: 'outdated',
        reasons: ['scorer'],
        view: 'all',
        filters: {},
      });
      expect(profile.states.map((state) => state.posting_id)).toEqual([
        'p-profile',
      ]);
      expect(profile.unscorableJobs).toBe(1);
    });

    it('counts a score of the code scorer (format version 2) as outdated for the scorer', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        scored('p-code', { match_score: { ...current, version: 2 } }),
        scored('p-judged'),
      ]);

      const resolved = await resolver.resolve(
        USER,
        { kind: 'outdated', reasons: ['scorer'] },
        { pending: new Set(), freeLeft: 0, now: NOW },
      );

      expect(resolved.states.map((state) => state.posting_id)).toEqual([
        'p-code',
      ]);
    });

    it('caps an outdated selection at the free scores left when the run would be free', async () => {
      prisma.userJobState.findMany.mockResolvedValue(
        Array.from({ length: 30 }, (_, index) =>
          scored(`p-${index}`, { match_profile_fingerprint: 'fp-old' }),
        ),
      );

      const resolved = await resolver.resolve(
        USER,
        { kind: 'outdated' },
        { pending: new Set(), freeLeft: 25, now: NOW },
      );

      expect(resolved.states).toHaveLength(25);
      expect(resolved).toMatchObject({ cap: 25, capped: true });
      expect(resolved.matchingJobs).toBe(30);
    });

    it('caps an outdated selection at 200 postings', async () => {
      prisma.userJobState.findMany.mockResolvedValue(
        Array.from({ length: 205 }, (_, index) =>
          scored(`p-${index}`, { match_profile_fingerprint: 'fp-old' }),
        ),
      );

      const resolved = await resolver.resolve(
        USER,
        { kind: 'outdated' },
        { pending: new Set(), freeLeft: 0, now: NOW },
      );

      expect(resolved.states).toHaveLength(200);
      expect(resolved.capped).toBe(true);
      expect(resolved.matchingJobs).toBe(205);
    });
  });

  describe('filters and top', () => {
    it('reads the unscored rows of the feed query by relevance, leaving pending ones out', async () => {
      prisma.userJobState.count
        .mockResolvedValueOnce(9) // matching
        .mockResolvedValueOnce(2) // of them pending
        .mockResolvedValueOnce(3); // excerpts not pending
      prisma.userJobState.findMany.mockResolvedValue([
        row('a'),
        row('b', { posting: posting('b', { description: 'short' }) }),
        row('c', {
          custom_description: LONG,
          posting: posting('c', {
            description: '',
            description_complete: false,
          }),
        }),
      ]);
      const filters = {
        remote: true,
        matchTiers: ['strong' as const],
        keywordExcludes: ['senior'],
      };

      const resolved = await resolver.resolve(
        USER,
        { kind: 'filters', filters, view: 'saved' },
        { pending: new Set(['p', 'q']), freeLeft: 0, now: NOW },
      );

      const feed = buildFeedQuery(
        { remote: true, keywordExcludes: ['senior'], view: 'saved' },
        { userId: USER, now: NOW, termMatchIds: [] },
      );
      const base = { AND: [feed.where, { match_scored_at: null }] };
      const open = { AND: [base, { posting_id: { notIn: ['p', 'q'] } }] };
      expect(prisma.userJobState.count.mock.calls).toEqual([
        [{ where: base }],
        [{ where: { AND: [base, { posting_id: { in: ['p', 'q'] } }] } }],
        [{ where: { AND: [open, EXCERPT_ONLY_WHERE] } }],
      ]);
      const [args] = prisma.userJobState.findMany.mock.calls[0] as [
        Prisma.UserJobStateFindManyArgs,
      ];
      // Excerpts are left out in the query, so they never use up the rows read.
      expect(args.where).toEqual({ AND: [open, { NOT: EXCERPT_ONLY_WHERE }] });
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
        // 3 excerpts, 1 too short.
        unscorableJobs: 4,
        cap: 200,
        // 9 - 2 - 4 = 3 selectable, 2 read.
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

    it('takes at most n, and the free scores left when free, skipping unscorable rows on the way', async () => {
      const rows = [
        row('a'),
        row('short', { posting: posting('short', { description: 'x' }) }),
        row('b'),
        row('c'),
      ];
      prisma.userJobState.findMany.mockResolvedValue(rows);
      prisma.userJobState.count
        .mockResolvedValueOnce(4) // matching
        .mockResolvedValueOnce(0); // excerpts

      const top = await resolver.resolve(
        USER,
        { kind: 'top', n: 2 },
        { pending: new Set(), freeLeft: 0 },
      );

      expect(top.states.map((state) => state.posting_id)).toEqual(['a', 'b']);
      expect(top).toMatchObject({
        unscorableJobs: 1,
        capped: true,
        json: { kind: 'top', n: 2, view: 'all', filters: {} },
      });
      expect(prisma.userJobState.findMany.mock.calls[0][0].take).toBe(12);
      // No pending posting: no count of them, no notIn.
      expect(prisma.userJobState.count).toHaveBeenCalledTimes(2);
      expect(prisma.userJobState.findMany.mock.calls[0][0].where).toEqual({
        AND: [expect.anything(), { NOT: EXCERPT_ONLY_WHERE }],
      });

      prisma.userJobState.findMany.mockClear();
      const free = await resolver.resolve(
        USER,
        { kind: 'top', n: 200 },
        { pending: new Set(), freeLeft: 12 },
      );
      expect(free.cap).toBe(12);
      expect(prisma.userJobState.findMany.mock.calls[0][0].take).toBe(22);
    });

    it('is not capped when every selectable row was taken', async () => {
      prisma.userJobState.findMany.mockResolvedValue([row('a'), row('b')]);
      prisma.userJobState.count
        .mockResolvedValueOnce(2) // matching
        .mockResolvedValueOnce(0); // excerpts

      const resolved = await resolver.resolve(
        USER,
        { kind: 'top', n: 5 },
        { pending: new Set(), freeLeft: 0 },
      );

      expect(resolved).toMatchObject({ capped: false, matchingJobs: 2 });
    });

    it("selects from view all's jobs of the newest search run only", async () => {
      prisma.jobSearchRun.findFirst.mockResolvedValue({
        id: 'run-9',
        started_at: NOW,
      });

      await resolver.resolve(
        USER,
        { kind: 'top', n: 5 },
        { pending: new Set(), freeLeft: 0, now: NOW },
      );

      const [args] = prisma.userJobState.findMany.mock.calls[0] as [
        Prisma.UserJobStateFindManyArgs,
      ];
      expect(JSON.stringify(args.where)).toContain('"last_run_id":"run-9"');
    });

    it('counts the excerpts it leaves out, and is not capped by them', async () => {
      prisma.userJobState.findMany.mockResolvedValue([row('a')]);
      prisma.userJobState.count
        .mockResolvedValueOnce(5) // matching
        .mockResolvedValueOnce(4); // excerpts

      const resolved = await resolver.resolve(
        USER,
        { kind: 'top', n: 25 },
        { pending: new Set(), freeLeft: 0 },
      );

      expect(resolved.states.map((state) => state.posting_id)).toEqual(['a']);
      expect(resolved).toMatchObject({
        matchingJobs: 5,
        unscorableJobs: 4,
        capped: false,
      });
    });
  });

  describe('stacks', () => {
    /** An unscored row of `company`, read without its description. */
    const stacked = (
      id: string,
      company: string,
      overrides: Record<string, unknown> = {},
    ) =>
      row(id, {
        posting: { company, description_complete: true },
        ...overrides,
      });
    const stacks = (stackKeys: string[], overrides = {}) => ({
      kind: 'stacks' as const,
      stackKeys,
      filters: {},
      view: 'all' as const,
      sort: 'found' as const,
      ...overrides,
    });
    const ids = (resolved: { states: Array<{ posting_id: string }> }) =>
      resolved.states.map((state) => state.posting_id);

    it('selects every unscored job of the listed stacks, in key order, the feed sort inside each', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        stacked('a1', 'Acme'),
        stacked('g1', 'Globex'),
        stacked('a2', 'ACME, Inc.'),
        stacked('u1', 'Unknown Company'),
        stacked('x1', 'Initech'),
        stacked('a3', 'acme'),
        stacked('g2', 'Globex'),
        stacked('u2', 'Unknown Company'),
        stacked('l1', 'Acme Labs'),
        ...['a4', 'a5', 'a6', 'a7'].map((id) => stacked(id, 'Acme')),
      ]);

      const resolved = await resolver.resolve(
        USER,
        stacks(['globex', 'acme', 'posting:u2', 'globex']),
        { pending: new Set(), freeLeft: 0, now: NOW },
      );

      // Every Acme job, not only the 5 a feed page holds; a placeholder
      // company only by its posting key; a longer name is another stack.
      expect(ids(resolved)).toEqual([
        'g1',
        'g2',
        'a1',
        'a2',
        'a3',
        'a4',
        'a5',
        'a6',
        'a7',
        'u2',
      ]);
      expect(resolved).toMatchObject({
        kind: 'stacks',
        notFound: [],
        matchingJobs: 10,
        alreadyQueuedJobs: 0,
        unscorableJobs: 0,
        cap: 200,
        capped: false,
        json: {
          kind: 'stacks',
          stackKeys: ['globex', 'acme', 'posting:u2'],
          view: 'all',
          sort: 'found',
          filters: {},
        },
      });
      const [args] = prisma.userJobState.findMany.mock.calls[0] as [
        Prisma.UserJobStateFindManyArgs,
      ];
      // The unscored rows of the user's feed, in the feed order, without
      // descriptions.
      const feed = buildFeedQuery(
        { view: 'all', sort: 'found' },
        { userId: USER, now: NOW },
      );
      expect(args.where).toEqual({
        AND: [feed.where, { match_scored_at: null }],
      });
      expect(args.orderBy).toEqual(FEED_SORT_ORDERS.found());
      expect(args.select).toEqual({
        posting_id: true,
        custom_description: true,
        match_scored_at: true,
        posting: { select: { company: true, description_complete: true } },
      });
      // Only the postings taken are read in full.
      expect(prisma.jobPosting.findMany).toHaveBeenCalledWith({
        where: { id: { in: ids(resolved) } },
      });
    });

    it('applies the filters as the feed does, matchTiers included, and the sort', async () => {
      const filters = {
        remote: true,
        matchTiers: ['unscored' as const, 'strong' as const],
        keywordExcludes: ['senior'],
      };

      const resolved = await resolver.resolve(
        USER,
        stacks(['acme'], { filters, sort: 'posted' }),
        { pending: new Set(), freeLeft: 0, now: NOW },
      );

      const feed = buildFeedQuery(
        { ...filters, view: 'all', sort: 'posted' },
        { userId: USER, now: NOW, termMatchIds: [] },
      );
      const [args] = prisma.userJobState.findMany.mock.calls[0] as [
        Prisma.UserJobStateFindManyArgs,
      ];
      expect(args.where).toEqual({
        AND: [feed.where, { match_scored_at: null }],
      });
      expect(JSON.stringify(args.where)).toContain('match_tier');
      expect(args.orderBy).toEqual(FEED_SORT_ORDERS.posted());
      expect(resolved).toMatchObject({
        states: [],
        matchingJobs: 0,
        capped: false,
        json: { kind: 'stacks', sort: 'posted', filters },
      });
    });

    it('leaves out pending, excerpt and too-short jobs and counts them', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        stacked('ok', 'Acme'),
        stacked('pending', 'Acme'),
        stacked('excerpt', 'Acme', {
          posting: { company: 'Acme', description_complete: false },
        }),
        stacked('short', 'Acme'),
        stacked('pasted', 'Acme', {
          custom_description: LONG,
          posting: { company: 'Acme', description_complete: false },
        }),
      ]);
      fullPostings.set('short', posting('short', { description: 'Short.' }));
      fullPostings.set(
        'pasted',
        posting('pasted', { description: '', description_complete: false }),
      );

      const resolved = await resolver.resolve(USER, stacks(['acme']), {
        pending: new Set(['pending']),
        freeLeft: 0,
        now: NOW,
      });

      expect(ids(resolved)).toEqual(['ok', 'pasted']);
      expect(resolved).toMatchObject({
        matchingJobs: 5,
        alreadyQueuedJobs: 1,
        unscorableJobs: 2,
        capped: false,
      });
    });

    it('caps at 200 postings, and at the free scores left when the run would be free', async () => {
      prisma.userJobState.findMany.mockResolvedValue(
        Array.from({ length: 205 }, (_, index) =>
          stacked(`p-${index}`, 'Acme'),
        ),
      );

      const paid = await resolver.resolve(USER, stacks(['acme']), {
        pending: new Set(),
        freeLeft: 0,
        now: NOW,
      });
      const free = await resolver.resolve(USER, stacks(['acme']), {
        pending: new Set(),
        freeLeft: 25,
        now: NOW,
      });

      expect(paid.states).toHaveLength(200);
      expect(paid).toMatchObject({ matchingJobs: 205, cap: 200, capped: true });
      expect(ids(free)).toEqual(ids(paid).slice(0, 25));
      expect(free).toMatchObject({ matchingJobs: 205, cap: 25, capped: true });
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
