import type { Prisma } from '@prisma/client';
import { FeedQueryDto } from './dto/feed.dto';
import {
  FeedFlagRow,
  buildFeedQuery,
  feedCountWheres,
  isNewState,
  isScoreOutdated,
  isStalePosting,
  newCountWhere,
} from './feed-query.builder';

const USER = 'auth0|user-1';
const NOW = new Date('2026-10-08T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY);
}

function build(params: FeedQueryDto) {
  return buildFeedQuery(params, { userId: USER, now: NOW });
}

/** The `AND` conditions of a built query. */
function conditionsOf(params: FeedQueryDto): Prisma.UserJobStateWhereInput[] {
  const { where } = build(params);
  expect(where.auth0_user_id).toBe(USER);
  return where.AND as Prisma.UserJobStateWhereInput[];
}

const POSTED_WITHIN_60 = {
  posting: { OR: [{ posted_at: null }, { posted_at: { gte: daysAgo(60) } }] },
};
const POSTED_WITHIN_30 = {
  posting: { OR: [{ posted_at: null }, { posted_at: { gte: daysAgo(30) } }] },
};
const SEEN_WITHIN_14 = { posting: { last_seen_at: { gte: daysAgo(14) } } };

describe('buildFeedQuery', () => {
  it('defaults to view all, age default, sort found, page 1 of 20', () => {
    const query = build({});

    expect(query).toEqual({
      where: {
        auth0_user_id: USER,
        AND: [{ hidden_at: null }, POSTED_WITHIN_60],
      },
      orderBy: [
        { first_found_at: 'desc' },
        { relevance_rank: { sort: 'asc', nulls: 'last' } },
        { id: 'asc' },
      ],
      skip: 0,
      take: 20,
      page: 1,
      limit: 20,
    });
  });

  describe('view (with age all, so only the view condition remains)', () => {
    it.each<[FeedQueryDto['view'], Prisma.UserJobStateWhereInput]>([
      ['all', { hidden_at: null }],
      ['saved', { saved_at: { not: null } }],
      ['applied', { applied_at: { not: null } }],
      ['hidden', { hidden_at: { not: null } }],
    ])('%s', (view, condition) => {
      expect(conditionsOf({ view, age: 'all' })).toEqual([condition]);
    });

    it('saved and applied views do not exclude hidden postings', () => {
      for (const view of ['saved', 'applied'] as const) {
        const json = JSON.stringify(conditionsOf({ view }));
        expect(json).not.toContain('hidden_at');
      }
    });
  });

  describe('age', () => {
    it.each<[FeedQueryDto['view'], Prisma.UserJobStateWhereInput[]]>([
      ['all', [{ hidden_at: null }, POSTED_WITHIN_60]],
      ['saved', [{ saved_at: { not: null } }]],
      ['applied', [{ applied_at: { not: null } }]],
      ['hidden', [{ hidden_at: { not: null } }]],
    ])(
      'absent: default for view all, all for other views (%s)',
      (view, expected) => {
        expect(conditionsOf({ view })).toEqual(expected);
      },
    );

    it('default: posted within 60 days or no posted date', () => {
      expect(conditionsOf({ view: 'saved', age: 'default' })).toEqual([
        { saved_at: { not: null } },
        POSTED_WITHIN_60,
      ]);
    });

    it('fresh: the default rule plus not stale (posted within 30 days, seen within 14)', () => {
      expect(conditionsOf({ age: 'fresh' })).toEqual([
        { hidden_at: null },
        POSTED_WITHIN_60,
        POSTED_WITHIN_30,
        SEEN_WITHIN_14,
      ]);
    });

    it('all: no age condition', () => {
      expect(conditionsOf({ age: 'all' })).toEqual([{ hidden_at: null }]);
    });
  });

  describe('filters (view all, age all)', () => {
    it.each<[string, FeedQueryDto, Prisma.UserJobStateWhereInput]>([
      ['remote true', { remote: true }, { posting: { is_remote: true } }],
      ['remote false', { remote: false }, { posting: { is_remote: false } }],
      [
        'salaryMin: COALESCE(salary_max, salary_min) >= value',
        { salaryMin: 90000 },
        {
          posting: {
            OR: [
              { salary_max: { gte: 90000 } },
              { salary_max: null, salary_min: { gte: 90000 } },
            ],
          },
        },
      ],
      [
        'salaryMin 0 still excludes postings without a salary',
        { salaryMin: 0 },
        {
          posting: {
            OR: [
              { salary_max: { gte: 0 } },
              { salary_max: null, salary_min: { gte: 0 } },
            ],
          },
        },
      ],
      [
        'sources',
        { sources: ['jsearch', 'fixture'] },
        { posting: { source: { in: ['jsearch', 'fixture'] } } },
      ],
      ['matchTier', { matchTier: 'strong' }, { match_tier: 'strong' }],
    ])('%s', (_label, params, condition) => {
      expect(conditionsOf({ ...params, age: 'all' })).toEqual([
        { hidden_at: null },
        condition,
      ]);
    });

    it('an empty source list is no filter', () => {
      expect(conditionsOf({ sources: [], age: 'all' })).toEqual([
        { hidden_at: null },
      ]);
    });

    it('combines every condition with AND (salary and age ORs side by side)', () => {
      const conditions = conditionsOf({
        view: 'saved',
        age: 'default',
        remote: true,
        salaryMin: 50000,
        sources: ['fixture'],
        matchTier: 'moderate',
      });

      expect(conditions).toHaveLength(6);
      expect(conditions[0]).toEqual({ saved_at: { not: null } });
      expect(conditions[1]).toEqual(POSTED_WITHIN_60);
      expect(conditions.slice(2)).toEqual([
        { posting: { is_remote: true } },
        expect.objectContaining({ posting: expect.anything() }),
        { posting: { source: { in: ['fixture'] } } },
        { match_tier: 'moderate' },
      ]);
    });
  });

  describe('sort (every order ends with the id tie-break)', () => {
    it.each<
      [FeedQueryDto['sort'], Prisma.UserJobStateOrderByWithRelationInput[]]
    >([
      [
        'found',
        [
          { first_found_at: 'desc' },
          { relevance_rank: { sort: 'asc', nulls: 'last' } },
          { id: 'asc' },
        ],
      ],
      [
        'posted',
        [
          { posting: { posted_at: { sort: 'desc', nulls: 'last' } } },
          { first_found_at: 'desc' },
          { id: 'asc' },
        ],
      ],
      [
        'match',
        [
          { match_overall: { sort: 'desc', nulls: 'last' } },
          { first_found_at: 'desc' },
          { id: 'asc' },
        ],
      ],
      [
        'relevance',
        [
          { last_found_at: 'desc' },
          { relevance_rank: { sort: 'asc', nulls: 'last' } },
          { id: 'asc' },
        ],
      ],
    ])('%s', (sort, orderBy) => {
      expect(build({ sort }).orderBy).toEqual(orderBy);
    });

    it('returns a fresh array per call', () => {
      expect(build({ sort: 'match' }).orderBy).not.toBe(
        build({ sort: 'match' }).orderBy,
      );
    });
  });

  it.each([
    [{ page: 1, limit: 20 }, 0, 20],
    [{ page: 3, limit: 10 }, 20, 10],
    [{ page: 50, limit: 50 }, 2450, 50],
  ])('paging %p skips %i and takes %i', (params, skip, take) => {
    expect(build(params)).toMatchObject({ skip, take, ...params });
  });
});

describe('feed counts', () => {
  it('saved, applied and hidden count the set timestamps of the user', () => {
    expect(feedCountWheres(USER)).toEqual({
      saved: { auth0_user_id: USER, saved_at: { not: null } },
      applied: { auth0_user_id: USER, applied_at: { not: null } },
      hidden: { auth0_user_id: USER, hidden_at: { not: null } },
    });
  });

  it('new: entered with the latest run, never seen, not hidden', () => {
    const startedAt = daysAgo(1);
    expect(newCountWhere(USER, startedAt)).toEqual({
      auth0_user_id: USER,
      first_found_at: { gte: startedAt },
      seen_at: null,
      hidden_at: null,
    });
  });
});

describe('feed flags', () => {
  const RUN_STARTED = daysAgo(1);

  describe('isNewState', () => {
    it.each<[string, Partial<FeedFlagRow>, Date | null, boolean]>([
      ['found with the latest run, unseen', {}, RUN_STARTED, true],
      [
        'found at exactly the run start',
        { first_found_at: RUN_STARTED },
        RUN_STARTED,
        true,
      ],
      [
        'found before the latest run',
        { first_found_at: daysAgo(2) },
        RUN_STARTED,
        false,
      ],
      ['seen', { seen_at: NOW }, RUN_STARTED, false],
      ['hidden', { hidden_at: NOW }, RUN_STARTED, false],
      ['no finished run', {}, null, false],
    ])('%s', (_label, overrides, startedAt, expected) => {
      const row = {
        first_found_at: RUN_STARTED,
        seen_at: null,
        hidden_at: null,
        ...overrides,
      };
      expect(isNewState(row, startedAt)).toBe(expected);
    });
  });

  describe('isStalePosting', () => {
    it.each<[string, Date | null, Date, boolean]>([
      ['posted today, seen today', NOW, NOW, false],
      ['no posted date, seen today', null, NOW, false],
      ['posted 30 days ago exactly', daysAgo(30), NOW, false],
      ['posted 31 days ago', daysAgo(31), NOW, true],
      ['not seen for 14 days exactly', NOW, daysAgo(14), false],
      ['not seen for 15 days', NOW, daysAgo(15), true],
      ['no posted date, not seen for 20 days', null, daysAgo(20), true],
      ['both stale', daysAgo(40), daysAgo(20), true],
    ])('%s', (_label, postedAt, lastSeenAt, expected) => {
      expect(
        isStalePosting({ posted_at: postedAt, last_seen_at: lastSeenAt }, NOW),
      ).toBe(expected);
    });
  });

  describe('isScoreOutdated', () => {
    type OutdatedRow = Parameters<typeof isScoreOutdated>[0];
    const scored: OutdatedRow = {
      match_score: { overall: 80 },
      match_scored_at: NOW,
      match_profile_fingerprint: 'fp-1',
      match_content_hash: 'hash-1',
      posting: { posted_at: NOW, last_seen_at: NOW, content_hash: 'hash-1' },
    };

    it.each<[string, Partial<OutdatedRow>, boolean]>([
      ['same fingerprint and content', {}, false],
      ['profile changed', { match_profile_fingerprint: 'fp-0' }, true],
      ['no stored fingerprint', { match_profile_fingerprint: null }, true],
      [
        'posting content changed',
        { posting: { ...scored.posting, content_hash: 'hash-2' } },
        true,
      ],
      [
        'both changed',
        { match_profile_fingerprint: 'fp-0', match_content_hash: 'hash-0' },
        true,
      ],
      [
        'not scored (even with other fields differing)',
        { match_score: null, match_profile_fingerprint: 'fp-0' },
        false,
      ],
      ['no scored time', { match_scored_at: null }, false],
    ])('%s', (_label, overrides, expected) => {
      expect(isScoreOutdated({ ...scored, ...overrides }, 'fp-1')).toBe(
        expected,
      );
    });
  });
});
