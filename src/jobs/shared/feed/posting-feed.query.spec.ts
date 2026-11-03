import { Prisma } from '@prisma/client';
import {
  BOARD_SORTS,
  type BoardSortRow,
  loadedStacks,
  pageStackKey,
  pageStacks,
  postedWindow,
  postedWindowCondition,
  postedWindowSql,
  postingFilterConditions,
  postingFilterParts,
  stackFeedItems,
  termConditionsSql,
  termsPattern,
  toFeedFacets,
} from './posting-feed.query';

const NOW = new Date('2026-10-16T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY);
describe('postingFilterParts', () => {
  it('has no part without a filter (empty lists included)', () => {
    expect(
      postingFilterParts(
        { employmentTypes: [], seniorities: [], sources: [] },
        { now: NOW },
      ),
    ).toEqual({});
    expect(postingFilterConditions({}, { now: NOW })).toEqual([]);
  });

  it('spells each posting condition as the dashboard does', () => {
    const parts = postingFilterParts(
      {
        hideStale: true,
        remote: false,
        employmentTypes: ['FULLTIME', 'INTERN', 'FULLTIME'],
        seniorities: ['senior', 'mid'],
        maxYearsExperience: 3,
        salaryMin: 4_000,
        salaryRequired: true,
        sources: ['ashby', 'ashby', 'lever'],
        eligibleCountries: ['AR', 'AR', 'BR'],
      },
      { now: NOW, salaryMinUsd: 48_000 },
    );

    expect(parts).toEqual({
      notStale: {
        AND: [
          { OR: [{ posted_at: null }, { posted_at: { gte: daysAgo(90) } }] },
          { OR: [{ expires_at: null }, { expires_at: { gte: NOW } }] },
        ],
      },
      remote: { is_remote: false },
      employmentTypes: { employment_type: { in: ['FULLTIME', 'INTERN'] } },
      seniorities: {
        OR: [{ seniority: { in: ['senior', 'mid'] } }, { seniority: null }],
      },
      maxYears: {
        OR: [
          { min_years_experience: null },
          { min_years_experience: { lte: 3 } },
        ],
      },
      salaryMin: {
        OR: [
          { salary_max_usd: { gte: 48_000 } },
          { salary_max_usd: null, salary_min_usd: { gte: 48_000 } },
          { salary_max_usd: null, salary_min_usd: null },
        ],
      },
      salaryRequired: {
        OR: [{ salary_min: { not: null } }, { salary_max: { not: null } }],
      },
      sources: { source: { in: ['ashby', 'lever'] } },
      eligibility: {
        OR: [
          {
            remote_scope: 'restricted',
            location_restrictions: { hasSome: ['AR', 'BR'] },
          },
          { remote_scope: 'worldwide' },
          { remote_scope: null, country: { in: ['AR', 'BR'] } },
        ],
      },
    });
  });

  it('reads salaryMin as annual USD without a conversion, and seniorities without mid as a plain list', () => {
    const parts = postingFilterParts(
      { salaryMin: 90_000, seniorities: ['lead'] },
      { now: NOW },
    );

    expect(parts.salaryMin).toEqual({
      OR: [
        { salary_max_usd: { gte: 90_000 } },
        { salary_max_usd: null, salary_min_usd: { gte: 90_000 } },
        { salary_max_usd: null, salary_min_usd: null },
      ],
    });
    expect(parts.seniorities).toEqual({ seniority: { in: ['lead'] } });
  });

  it('drops worldwide postings with excludeWorldwide, with or without countries', () => {
    expect(
      postingFilterParts(
        { eligibleCountries: ['PT'], excludeWorldwide: true },
        { now: NOW },
      ).eligibility,
    ).toEqual({
      OR: [
        {
          remote_scope: 'restricted',
          location_restrictions: { hasSome: ['PT'] },
        },
        { remote_scope: null, country: { in: ['PT'] } },
      ],
    });
    expect(
      postingFilterParts({ excludeWorldwide: true }, { now: NOW }).eligibility,
    ).toEqual({
      OR: [{ remote_scope: null }, { remote_scope: { not: 'worldwide' } }],
    });
  });

  it('keeps remote postings of unknown reach with includeUnknownReach and countries only', () => {
    expect(
      postingFilterParts(
        { eligibleCountries: ['PT'], includeUnknownReach: true },
        { now: NOW },
      ).eligibility,
    ).toEqual({
      OR: [
        {
          remote_scope: 'restricted',
          location_restrictions: { hasSome: ['PT'] },
        },
        { remote_scope: 'worldwide' },
        { remote_scope: 'unknown' },
        { remote_scope: null, country: { in: ['PT'] } },
      ],
    });
    expect(
      postingFilterParts(
        {
          eligibleCountries: ['PT'],
          excludeWorldwide: true,
          includeUnknownReach: true,
        },
        { now: NOW },
      ).eligibility,
    ).toEqual({
      OR: [
        {
          remote_scope: 'restricted',
          location_restrictions: { hasSome: ['PT'] },
        },
        { remote_scope: 'unknown' },
        { remote_scope: null, country: { in: ['PT'] } },
      ],
    });
    expect(
      postingFilterParts({ includeUnknownReach: true }, { now: NOW })
        .eligibility,
    ).toBeUndefined();
    expect(
      postingFilterParts(
        { eligibleCountries: ['PT'], includeUnknownReach: false },
        { now: NOW },
      ).eligibility,
    ).toEqual(
      postingFilterParts({ eligibleCountries: ['PT'] }, { now: NOW })
        .eligibility,
    );
  });

  it('lists the parts in a fixed order: stale, remote, types, seniorities, years, salary, salary required, sources, eligibility', () => {
    const conditions = postingFilterConditions(
      {
        excludeWorldwide: true,
        sources: ['ashby'],
        salaryRequired: true,
        salaryMin: 1,
        maxYearsExperience: 1,
        seniorities: ['entry'],
        employmentTypes: ['PARTTIME'],
        remote: true,
        hideStale: true,
      },
      { now: NOW },
    );

    expect(conditions.map((condition) => Object.keys(condition))).toEqual([
      ['AND'],
      ['is_remote'],
      ['employment_type'],
      ['seniority'],
      ['OR'],
      ['OR'],
      ['OR'],
      ['source'],
      ['OR'],
    ]);
    expect(conditions[4]).toEqual(
      postingFilterParts({ maxYearsExperience: 1 }, { now: NOW }).maxYears,
    );
    expect(conditions[8]).toEqual(
      postingFilterParts({ excludeWorldwide: true }, { now: NOW }).eligibility,
    );
  });
});

describe('posted windows', () => {
  const sixty = { days: 60, keepUndated: true };

  it('an absent datePosted takes the default window, or none', () => {
    expect(postedWindow(undefined, sixty, NOW)).toEqual({
      since: daysAgo(60),
      keepUndated: true,
    });
    expect(postedWindow(undefined, null, NOW)).toBeNull();
  });

  it('any is no window; an explicit window drops undated postings', () => {
    expect(postedWindow('any', sixty, NOW)).toBeNull();
    expect(postedWindow('3days', null, NOW)).toEqual({
      since: daysAgo(3),
      keepUndated: false,
    });
  });

  it('as a posting condition', () => {
    expect(
      postedWindowCondition({ since: daysAgo(7), keepUndated: false }),
    ).toEqual({ posted_at: { gte: daysAgo(7) } });
    expect(
      postedWindowCondition({ since: daysAgo(60), keepUndated: true }),
    ).toEqual({
      OR: [{ posted_at: null }, { posted_at: { gte: daysAgo(60) } }],
    });
  });

  it('as SQL on an alias, the date a bound parameter compared in UTC', () => {
    const kept = postedWindowSql(
      { since: daysAgo(60), keepUndated: true },
      'p',
    );
    const strict = postedWindowSql(
      { since: daysAgo(1), keepUndated: false },
      'posting',
    );

    expect(kept.text).toBe(
      "(p.posted_at IS NULL OR p.posted_at >= $1::timestamptz AT TIME ZONE 'UTC')",
    );
    expect(kept.values).toEqual([daysAgo(60)]);
    expect(strict.text).toBe(
      "posting.posted_at >= $1::timestamptz AT TIME ZONE 'UTC'",
    );
    expect(strict.values).toEqual([daysAgo(1)]);
  });

  it('refuses an alias that is not a plain identifier', () => {
    expect(() =>
      postedWindowSql({ since: NOW, keepUndated: false }, 'p; DROP'),
    ).toThrow('Not a table alias');
    expect(() => termConditionsSql({ titleIncludes: ['x'] }, 'p.x')).toThrow(
      'Not a table alias',
    );
  });
});

describe('termConditionsSql', () => {
  it('is empty without a free-text list', () => {
    expect(termConditionsSql({ titleIncludes: [] }, 'p')).toEqual([]);
  });

  it('binds one pattern per column of each list, include as ANY and exclude as NONE', () => {
    const conditions = termConditionsSql(
      {
        titleIncludes: ['React'],
        keywordExcludes: ['.net', 'ruby'],
        companies: ["x'); DROP TABLE job_postings; --"],
        locations: ['Lisbon'],
      },
      'q',
    );
    const sql = Prisma.join(conditions, ' AND ');

    expect(sql.text).toBe(
      [
        '(q.title ~* $1)',
        'NOT (q.title ~* $2 OR q.description ~* $3)',
        '(q.company ~* $4)',
        '(q.location ~* $5)',
      ].join(' AND '),
    );
    expect(sql.values).toEqual([
      termsPattern(['React']),
      termsPattern(['.net', 'ruby']),
      termsPattern(['.net', 'ruby']),
      termsPattern(["x'); DROP TABLE job_postings; --"]),
      termsPattern(['Lisbon']),
    ]);
    expect(sql.text).not.toContain('DROP');
  });
});

describe('stacks over plain rows', () => {
  const rows = [
    { id: 'a1', company: 'EPAM Systems, Inc.' },
    { id: 'b1', company: 'Globex' },
    { id: 'a2', company: 'EPAM Systems' },
    { id: 'u1', company: 'Unknown Company' },
    { id: 'a3', company: 'epam systems' },
    { id: 'a4', company: 'EPAM' },
    { id: 'a5', company: 'EPAM Systems' },
    { id: 'a6', company: 'EPAM Systems' },
    { id: 'a7', company: 'EPAM Systems' },
  ];

  it('stackFeedItems places each stack at its first row', () => {
    expect(
      stackFeedItems(rows).map((stack) => [stack.key, stack.postingIds]),
    ).toEqual([
      ['epam systems', ['a1', 'a2', 'a3', 'a5', 'a6', 'a7']],
      ['globex', ['b1']],
      ['posting:u1', ['u1']],
      ['epam', ['a4']],
    ]);
  });

  it('pageStacks counts stacks, holds the first 5 jobs of each and counts every row', () => {
    const first = pageStacks(rows, 0, 2);
    const last = pageStacks(rows, 2, 2);

    expect(first).toEqual({
      stacks: [
        {
          key: 'epam systems',
          company: 'EPAM Systems, Inc.',
          postingIds: ['a1', 'a2', 'a3', 'a5', 'a6', 'a7'],
          held: ['a1', 'a2', 'a3', 'a5', 'a6'],
        },
        {
          key: 'globex',
          company: 'Globex',
          postingIds: ['b1'],
          held: ['b1'],
        },
      ],
      total: 9,
      stackTotal: 4,
      hasMore: true,
    });
    expect(last.stacks.map((stack) => stack.key)).toEqual([
      'posting:u1',
      'epam',
    ]);
    expect(last.hasMore).toBe(false);
    expect(pageStacks(rows, 4, 2)).toEqual({
      stacks: [],
      total: 9,
      stackTotal: 4,
      hasMore: false,
    });
  });

  it('loadedStacks keeps the held jobs that were read, and leaves out a stack with none', () => {
    const page = pageStacks(rows, 0, 2);

    expect(loadedStacks(page, new Set(['a2', 'a5']))).toEqual([
      {
        key: 'epam systems',
        company: 'EPAM Systems, Inc.',
        total: 6,
        postingIds: ['a2', 'a5'],
      },
    ]);
  });

  it('pageStackKey pages the rows of one stack, flat', () => {
    expect(pageStackKey(rows, 'epam systems', 2, 2)).toEqual({
      postingIds: ['a3', 'a5'],
      total: 6,
      hasMore: true,
    });
    expect(pageStackKey(rows, 'epam systems', 4, 2)).toEqual({
      postingIds: ['a6', 'a7'],
      total: 6,
      hasMore: false,
    });
    expect(pageStackKey(rows, 'posting:u1', 0, 20)).toEqual({
      postingIds: ['u1'],
      total: 1,
      hasMore: false,
    });
    expect(pageStackKey(rows, 'nobody', 0, 20)).toEqual({
      postingIds: [],
      total: 0,
      hasMore: false,
    });
  });
});

describe('BOARD_SORTS', () => {
  const row = (
    id: string,
    postedDaysAgo: number | null,
    firstSeenDaysAgo: number,
  ): BoardSortRow => ({
    id,
    posted_at: postedDaysAgo === null ? null : daysAgo(postedDaysAgo),
    first_seen_at: daysAgo(firstSeenDaysAgo),
  });
  const rows = [
    row('e', null, 3),
    row('b', 2, 0),
    row('d', null, 1),
    row('a', 1, 9),
    row('c', 2, 0),
    row('f', 5, 1),
  ];
  const order = (sort: keyof typeof BOARD_SORTS) =>
    [...rows].sort(BOARD_SORTS[sort]).map((sorted) => sorted.id);

  it('found: posted date, else first seen, newest first, then id', () => {
    // d (undated, seen 1 day ago) ties a; a wins on id.
    expect(order('found')).toEqual(['a', 'd', 'b', 'c', 'e', 'f']);
  });

  it('posted: posted date newest first and undated last, then first seen, then id', () => {
    expect(order('posted')).toEqual(['a', 'b', 'c', 'f', 'd', 'e']);
  });
});

describe('toFeedFacets', () => {
  it('counts a board row (no tier) as unscored', () => {
    const facets = toFeedFacets([
      {
        match_tier: null,
        posting: {
          is_remote: true,
          employment_type: 'FULLTIME',
          seniority: null,
          salary_min: null,
          salary_max: 90_000,
          company: 'Acme',
          location: 'Remote',
          country: null,
          location_restrictions: ['AR'],
          remote_scope: 'restricted',
        },
      },
    ]);

    expect(facets).toMatchObject({
      total: 1,
      workplace: { remote: 1, onsite: 0 },
      seniorities: { mid: 1 },
      withSalary: 1,
      matchTiers: { strong: 0, moderate: 0, weak: 0, unscored: 1 },
      companies: [{ value: 'Acme', count: 1 }],
      locations: [],
      countries: [{ value: 'AR', count: 1 }],
    });
  });
});
