import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { jobContentHash } from '../../shared/extraction/requirement-extractor.service';
import {
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
} from '../../shared/matching/match-judge.reply';
import { MANUAL_POSTING_SOURCE } from '../../shared/postings/posting.constants';
import { FeedQueryDto } from './dto/feed.dto';
import {
  FeedFlagRow,
  buildFeedQuery,
  buildTermMatchQuery,
  eligibilityCondition,
  feedCountWheres,
  feedStackKey,
  feedViewWhere,
  isNewState,
  isStalePosting,
  newCountWhere,
  type OutdatedRow,
  salaryMinInUsd,
  scoreOutdatedReason,
  termPattern,
  termsPattern,
} from './feed-query.builder';

const USER = 'auth0|user-1';
const NOW = new Date('2026-10-08T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY);
}

function build(params: FeedQueryDto, termMatchIds?: string[]) {
  return buildFeedQuery(params, { userId: USER, now: NOW, termMatchIds });
}

/** Every Jobs For You list and count leaves pasted postings out. */
const NOT_PASTED_WHERE = { posting: { source: { not: 'manual' } } };

/** The `AND` conditions of a built query. */
function conditionsOf(
  params: FeedQueryDto,
  termMatchIds?: string[],
): Prisma.UserJobStateWhereInput[] {
  const { where } = build(params, termMatchIds);
  expect(where.auth0_user_id).toBe(USER);
  return where.AND as Prisma.UserJobStateWhereInput[];
}

const POSTED_WITHIN_60 = {
  posting: { OR: [{ posted_at: null }, { posted_at: { gte: daysAgo(60) } }] },
};
const NOT_STALE = {
  posting: {
    AND: [
      { OR: [{ posted_at: null }, { posted_at: { gte: daysAgo(90) } }] },
      { OR: [{ expires_at: null }, { expires_at: { gte: NOW } }] },
    ],
  },
};

describe('buildFeedQuery', () => {
  it('defaults to view all, the 60-day date rule, sort found, page 1 of 20', () => {
    const query = build({});

    expect(query).toEqual({
      where: {
        auth0_user_id: USER,
        // Pasted postings belong to the New CV page, never to this feed.
        ...NOT_PASTED_WHERE,
        AND: [{ hidden_at: null, applied_at: null }, POSTED_WITHIN_60],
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

  describe('view (with datePosted any, so only the view condition remains)', () => {
    it.each<[FeedQueryDto['view'], Prisma.UserJobStateWhereInput]>([
      ['all', { hidden_at: null, applied_at: null }],
      ['saved', { saved_at: { not: null } }],
      ['applied', { applied_at: { not: null } }],
      ['hidden', { hidden_at: { not: null } }],
    ])('%s', (view, condition) => {
      expect(conditionsOf({ view, datePosted: 'any' })).toEqual([condition]);
    });

    it("all: the jobs of the user's newest search run only, when there is one", () => {
      const { where } = buildFeedQuery(
        { datePosted: 'any' },
        { userId: USER, now: NOW, searchRunId: 'run-2' },
      );
      expect(where.AND).toEqual([
        { hidden_at: null, applied_at: null, last_run_id: 'run-2' },
      ]);
    });

    it('saved, applied and hidden hold the marked jobs of every search', () => {
      for (const view of ['saved', 'applied', 'hidden'] as const) {
        const { where } = buildFeedQuery(
          { view, datePosted: 'any' },
          { userId: USER, now: NOW, searchRunId: 'run-2' },
        );
        expect(JSON.stringify(where)).not.toContain('last_run_id');
      }
    });

    it('saved and applied views do not exclude hidden postings', () => {
      for (const view of ['saved', 'applied'] as const) {
        const json = JSON.stringify(conditionsOf({ view }));
        expect(json).not.toContain('hidden_at');
      }
    });

    it('saved and hidden views do not exclude applied postings', () => {
      for (const view of ['saved', 'hidden'] as const) {
        const json = JSON.stringify(conditionsOf({ view }));
        expect(json).not.toContain('applied_at');
      }
    });
  });

  describe('datePosted', () => {
    it.each<[FeedQueryDto['view'], Prisma.UserJobStateWhereInput[]]>([
      ['all', [{ hidden_at: null, applied_at: null }, POSTED_WITHIN_60]],
      ['saved', [{ saved_at: { not: null } }]],
      ['applied', [{ applied_at: { not: null } }]],
      ['hidden', [{ hidden_at: { not: null } }]],
    ])(
      'absent: the 60-day rule for view all, no limit for other views (%s)',
      (view, expected) => {
        expect(conditionsOf({ view })).toEqual(expected);
      },
    );

    it.each<[FeedQueryDto['datePosted'], number]>([
      ['day', 1],
      ['3days', 3],
      ['week', 7],
      ['2weeks', 14],
      ['month', 30],
    ])(
      '%s: posted within %i days, postings without a date excluded',
      (datePosted, days) => {
        expect(conditionsOf({ datePosted })).toEqual([
          { hidden_at: null, applied_at: null },
          { posting: { posted_at: { gte: daysAgo(days) } } },
        ]);
        expect(conditionsOf({ view: 'saved', datePosted })).toEqual([
          { saved_at: { not: null } },
          { posting: { posted_at: { gte: daysAgo(days) } } },
        ]);
      },
    );

    it('any: no date condition, in every view', () => {
      expect(conditionsOf({ datePosted: 'any' })).toEqual([
        { hidden_at: null, applied_at: null },
      ]);
      expect(conditionsOf({ view: 'hidden', datePosted: 'any' })).toEqual([
        { hidden_at: { not: null } },
      ]);
    });
  });

  describe('filters (view all, datePosted any)', () => {
    it.each<[string, FeedQueryDto, Prisma.UserJobStateWhereInput]>([
      ['remote true', { remote: true }, { posting: { is_remote: true } }],
      ['remote false', { remote: false }, { posting: { is_remote: false } }],
      [
        'employmentTypes, each once',
        { employmentTypes: ['FULLTIME', 'INTERN', 'FULLTIME'] },
        { posting: { employment_type: { in: ['FULLTIME', 'INTERN'] } } },
      ],
      [
        'seniorities without mid',
        { seniorities: ['senior', 'lead'] },
        { posting: { seniority: { in: ['senior', 'lead'] } } },
      ],
      [
        'seniorities with mid also keep unclassified postings',
        { seniorities: ['entry', 'mid'] },
        {
          posting: {
            OR: [{ seniority: { in: ['entry', 'mid'] } }, { seniority: null }],
          },
        },
      ],
      [
        'maxYearsExperience keeps postings that state none',
        { maxYearsExperience: 3 },
        {
          posting: {
            OR: [
              { min_years_experience: null },
              { min_years_experience: { lte: 3 } },
            ],
          },
        },
      ],
      [
        'maxYearsExperience 0',
        { maxYearsExperience: 0 },
        {
          posting: {
            OR: [
              { min_years_experience: null },
              { min_years_experience: { lte: 0 } },
            ],
          },
        },
      ],
      [
        'salaryMin: COALESCE(salary_max_usd, salary_min_usd) >= value (annual USD), no USD salary kept',
        { salaryMin: 90000 },
        {
          posting: {
            OR: [
              { salary_max_usd: { gte: 90000 } },
              { salary_max_usd: null, salary_min_usd: { gte: 90000 } },
              { salary_max_usd: null, salary_min_usd: null },
            ],
          },
        },
      ],
      [
        'salaryMin 0',
        { salaryMin: 0 },
        {
          posting: {
            OR: [
              { salary_max_usd: { gte: 0 } },
              { salary_max_usd: null, salary_min_usd: { gte: 0 } },
              { salary_max_usd: null, salary_min_usd: null },
            ],
          },
        },
      ],
      [
        'salaryRequired',
        { salaryRequired: true },
        {
          posting: {
            OR: [{ salary_min: { not: null } }, { salary_max: { not: null } }],
          },
        },
      ],
      ['hideStale: not "may be closed"', { hideStale: true }, NOT_STALE],
      ['hideViewed', { hideViewed: true }, { seen_at: null }],
      [
        'sources',
        { sources: ['jsearch', 'fixture'] },
        { posting: { source: { in: ['jsearch', 'fixture'] } } },
      ],
      [
        'matchTiers',
        { matchTiers: ['strong', 'moderate'] },
        { match_tier: { in: ['strong', 'moderate'] } },
      ],
      [
        'matchTiers with unscored',
        { matchTiers: ['weak', 'unscored'] },
        { OR: [{ match_tier: { in: ['weak'] } }, { match_tier: null }] },
      ],
      [
        'matchTiers unscored only',
        { matchTiers: ['unscored'] },
        { match_tier: null },
      ],
      [
        'eligibleCountries: restricted to any, worldwide, or on-site in any',
        { eligibleCountries: ['AR', 'BR', 'AR'] },
        {
          posting: {
            OR: [
              {
                remote_scope: 'restricted',
                location_restrictions: { hasSome: ['AR', 'BR'] },
              },
              { remote_scope: 'worldwide' },
              { remote_scope: null, country: { in: ['AR', 'BR'] } },
            ],
          },
        },
      ],
      [
        'eligibleCountries with excludeWorldwide',
        { eligibleCountries: ['AR'], excludeWorldwide: true },
        {
          posting: {
            OR: [
              {
                remote_scope: 'restricted',
                location_restrictions: { hasSome: ['AR'] },
              },
              { remote_scope: null, country: { in: ['AR'] } },
            ],
          },
        },
      ],
      [
        'eligibleCountries with includeUnknownReach also keeps unknown reach',
        { eligibleCountries: ['AR'], includeUnknownReach: true },
        {
          posting: {
            OR: [
              {
                remote_scope: 'restricted',
                location_restrictions: { hasSome: ['AR'] },
              },
              { remote_scope: 'worldwide' },
              { remote_scope: 'unknown' },
              { remote_scope: null, country: { in: ['AR'] } },
            ],
          },
        },
      ],
      [
        'excludeWorldwide alone drops worldwide postings only',
        { excludeWorldwide: true },
        {
          posting: {
            OR: [
              { remote_scope: null },
              { remote_scope: { not: 'worldwide' } },
            ],
          },
        },
      ],
    ])('%s', (_label, params, condition) => {
      expect(conditionsOf({ ...params, datePosted: 'any' })).toEqual([
        { hidden_at: null, applied_at: null },
        condition,
      ]);
    });

    it.each<[string, FeedQueryDto]>([
      ['an empty source list', { sources: [] }],
      ['an empty employment type list', { employmentTypes: [] }],
      ['an empty seniority list', { seniorities: [] }],
      ['an empty match tier list', { matchTiers: [] }],
      ['an empty country list', { eligibleCountries: [] }],
      ['excludeWorldwide false', { excludeWorldwide: false }],
      ['includeUnknownReach without countries', { includeUnknownReach: true }],
      [
        'salaryRequired and hideStale false',
        { salaryRequired: false, hideStale: false },
      ],
      [
        'hideViewed and hideApplied false',
        { hideViewed: false, hideApplied: false },
      ],
      [
        'hideApplied (view all already leaves applied postings out)',
        { hideApplied: true },
      ],
    ])('%s is no filter', (_label, params) => {
      expect(conditionsOf({ ...params, datePosted: 'any' })).toEqual([
        { hidden_at: null, applied_at: null },
      ]);
    });

    it('salaryMin with salaryRequired drops postings that list no salary', () => {
      const [, salaryMin, salaryRequired] = conditionsOf({
        datePosted: 'any',
        salaryMin: 90000,
        salaryRequired: true,
      });

      expect(JSON.stringify(salaryMin)).toContain(
        '{"salary_max_usd":null,"salary_min_usd":null}',
      );
      expect(salaryRequired).toEqual({
        posting: {
          OR: [{ salary_min: { not: null } }, { salary_max: { not: null } }],
        },
      });
    });

    it.each(['saved', 'applied', 'hidden'] as const)(
      'hideViewed applies to view all only, hideApplied to no view (%s)',
      (view) => {
        expect(
          conditionsOf({
            view,
            datePosted: 'any',
            hideViewed: true,
            hideApplied: true,
          }),
        ).toHaveLength(1);
      },
    );

    it('free-text filters: posting_id IN the matched ids', () => {
      expect(
        conditionsOf({ datePosted: 'any', titleIncludes: ['react'] }, [
          'p-1',
          'p-2',
        ]),
      ).toEqual([
        { hidden_at: null, applied_at: null },
        { posting_id: { in: ['p-1', 'p-2'] } },
      ]);
    });

    it('free-text filters that matched nothing keep no posting', () => {
      expect(
        conditionsOf({ datePosted: 'any', titleIncludes: ['cobol'] }, []),
      ).toEqual([
        { hidden_at: null, applied_at: null },
        { posting_id: { in: [] } },
      ]);
    });

    it('combines every condition with AND (salary, date and stale ORs side by side)', () => {
      const conditions = conditionsOf(
        {
          view: 'all',
          remote: true,
          salaryMin: 50000,
          sources: ['fixture'],
          matchTiers: ['moderate'],
          hideStale: true,
          hideViewed: true,
          hideApplied: true,
          employmentTypes: ['FULLTIME'],
          seniorities: ['senior'],
          maxYearsExperience: 5,
          salaryRequired: true,
          titleExcludes: ['Lead'],
        },
        ['p-9'],
      );

      expect(conditions).toEqual([
        { hidden_at: null, applied_at: null },
        POSTED_WITHIN_60,
        NOT_STALE,
        { seen_at: null },
        { posting: { is_remote: true } },
        { posting: { employment_type: { in: ['FULLTIME'] } } },
        { posting: { seniority: { in: ['senior'] } } },
        expect.objectContaining({ posting: expect.anything() }),
        expect.objectContaining({ posting: expect.anything() }),
        expect.objectContaining({ posting: expect.anything() }),
        { posting: { source: { in: ['fixture'] } } },
        { match_tier: { in: ['moderate'] } },
        { posting_id: { in: ['p-9'] } },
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

describe('termPattern', () => {
  it.each<[string, string]>([
    ['Java', '(^|[^[:alnum:]])Java([^[:alnum:]]|$)'],
    ['.net', '\\.net([^[:alnum:]]|$)'],
    ['c++', '(^|[^[:alnum:]])c\\+\\+'],
    ['c#', '(^|[^[:alnum:]])c\\#'],
    ['100%', '(^|[^[:alnum:]])100\\%'],
    ['a_b', '(^|[^[:alnum:]])a\\_b([^[:alnum:]]|$)'],
    ['(remote)', '\\(remote\\)'],
    ['C:\\temp', '(^|[^[:alnum:]])C\\:\\\\temp([^[:alnum:]]|$)'],
    ['$5^[x]', '\\$5\\^\\[x\\]'],
    ['Técnico', '(^|[^[:alnum:]])Técnico([^[:alnum:]]|$)'],
    [
      'machine learning',
      '(^|[^[:alnum:]])machine[[:space:]]+learning([^[:alnum:]]|$)',
    ],
  ])('%s becomes %s', (term, expected) => {
    expect(termPattern(term)).toBe(expected);
  });

  it('escapes every ASCII punctuation char', () => {
    const punctuation = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';

    expect(termPattern(punctuation)).toBe(
      [...punctuation].map((char) => `\\${char}`).join(''),
    );
  });

  it('joins the terms of a list as alternatives', () => {
    expect(termsPattern(['Java', '.net'])).toBe(
      `(${termPattern('Java')})|(${termPattern('.net')})`,
    );
  });
});

describe('buildTermMatchQuery', () => {
  it('is null without a free-text list (empty lists included)', () => {
    expect(buildTermMatchQuery(USER, {}, NOW)).toBeNull();
    expect(
      buildTermMatchQuery(
        USER,
        { titleIncludes: [], remote: true, matchTiers: ['strong'] },
        NOW,
      ),
    ).toBeNull();
  });

  /** The SQL text with whitespace collapsed. */
  const textOf = (sql: Prisma.Sql | null): string =>
    (sql as Prisma.Sql).text.replace(/\s+/g, ' ').trim();
  const SELECT = [
    'SELECT s.posting_id',
    'FROM "user_content"."user_job_states" AS s',
    'JOIN "user_content"."job_postings" AS p ON p.id = s.posting_id',
    'WHERE s.auth0_user_id = $1',
  ].join(' ');
  const SINCE = "$2::timestamptz AT TIME ZONE 'UTC'";

  it('selects the posting ids of the view and date rule of the user feed, each list a bound pattern', () => {
    const sql = buildTermMatchQuery(
      USER,
      {
        titleIncludes: ['React', 'Vue'],
        titleExcludes: ['Senior', 'Lead'],
        keywordIncludes: ['TypeScript'],
        keywordExcludes: ['ruby', '.net'],
        companies: ['Acme, Inc.'],
        excludeCompanies: ['Globex'],
        locations: ['Lisbon'],
      },
      NOW,
    ) as Prisma.Sql;

    expect(textOf(sql)).toBe(
      [
        SELECT,
        'AND s.hidden_at IS NULL AND s.applied_at IS NULL',
        `AND (p.posted_at IS NULL OR p.posted_at >= ${SINCE})`,
        'AND (p.title ~* $3)',
        'AND NOT (p.title ~* $4)',
        'AND (p.title ~* $5 OR p.description ~* $6)',
        'AND NOT (p.title ~* $7 OR p.description ~* $8)',
        'AND (p.company ~* $9)',
        'AND NOT (p.company ~* $10)',
        'AND (p.location ~* $11)',
      ].join(' '),
    );
    expect(sql.values).toEqual([
      USER,
      daysAgo(60),
      termsPattern(['React', 'Vue']),
      termsPattern(['Senior', 'Lead']),
      termsPattern(['TypeScript']),
      termsPattern(['TypeScript']),
      termsPattern(['ruby', '.net']),
      termsPattern(['ruby', '.net']),
      termsPattern(['Acme, Inc.']),
      termsPattern(['Globex']),
      termsPattern(['Lisbon']),
    ]);
  });

  it.each<[string, FeedQueryDto, string, unknown[]]>([
    [
      'an explicit window drops undated postings',
      { datePosted: 'week' },
      `AND s.hidden_at IS NULL AND s.applied_at IS NULL AND p.posted_at >= ${SINCE} AND (p.title ~* $3)`,
      [USER, daysAgo(7), termsPattern(['Go'])],
    ],
    [
      'datePosted any has no date rule',
      { datePosted: 'any' },
      'AND s.hidden_at IS NULL AND s.applied_at IS NULL AND (p.title ~* $2)',
      [USER, termsPattern(['Go'])],
    ],
    [
      'view saved has no default date rule',
      { view: 'saved' },
      'AND s.saved_at IS NOT NULL AND (p.title ~* $2)',
      [USER, termsPattern(['Go'])],
    ],
    [
      'view applied',
      { view: 'applied', datePosted: 'day' },
      `AND s.applied_at IS NOT NULL AND p.posted_at >= ${SINCE} AND (p.title ~* $3)`,
      [USER, daysAgo(1), termsPattern(['Go'])],
    ],
    [
      'view hidden',
      { view: 'hidden' },
      'AND s.hidden_at IS NOT NULL AND (p.title ~* $2)',
      [USER, termsPattern(['Go'])],
    ],
  ])('%s', (_label, params, conditions, values) => {
    const sql = buildTermMatchQuery(
      USER,
      { ...params, titleIncludes: ['Go'] },
      NOW,
    );

    expect(textOf(sql)).toBe(`${SELECT} ${conditions}`);
    expect(sql?.values).toEqual(values);
  });

  it("scans view all's jobs of the newest search run only, the run id bound", () => {
    const sql = buildTermMatchQuery(
      USER,
      { titleIncludes: ['Go'], datePosted: 'any' },
      NOW,
      'run-2',
    );

    expect(textOf(sql)).toBe(
      `${SELECT} AND s.hidden_at IS NULL AND s.applied_at IS NULL AND s.last_run_id = $2 AND (p.title ~* $3)`,
    );
    expect(sql?.values).toEqual([USER, 'run-2', termsPattern(['Go'])]);
    // Other views hold the marked jobs of every search.
    expect(
      buildTermMatchQuery(
        USER,
        { view: 'saved', titleIncludes: ['Go'] },
        NOW,
        'run-2',
      )?.values,
    ).not.toContain('run-2');
  });

  it('never interpolates a term into the SQL text', () => {
    const term = "x'); DROP TABLE job_postings; --";
    const sql = buildTermMatchQuery(
      USER,
      { companies: [term], datePosted: 'any' },
      NOW,
    ) as Prisma.Sql;

    expect(sql.text).not.toContain('DROP');
    expect(sql.values).toEqual([USER, termsPattern([term])]);
  });
});

describe('feedViewWhere', () => {
  it.each<[FeedQueryDto['view'] & string, Prisma.UserJobStateWhereInput]>([
    ['all', { hidden_at: null, applied_at: null }],
    ['saved', { saved_at: { not: null } }],
    ['applied', { applied_at: { not: null } }],
    ['hidden', { hidden_at: { not: null } }],
  ])('%s: the view condition only (no date rule)', (view, condition) => {
    expect(feedViewWhere(USER, view)).toEqual({
      auth0_user_id: USER,
      ...NOT_PASTED_WHERE,
      ...condition,
    });
  });

  it('all: the jobs of the newest search run, when there is one', () => {
    expect(feedViewWhere(USER, 'all', 'run-2')).toEqual({
      auth0_user_id: USER,
      ...NOT_PASTED_WHERE,
      hidden_at: null,
      applied_at: null,
      last_run_id: 'run-2',
    });
    expect(feedViewWhere(USER, 'saved', 'run-2')).toEqual({
      auth0_user_id: USER,
      ...NOT_PASTED_WHERE,
      saved_at: { not: null },
    });
  });
});

describe('feedStackKey', () => {
  it('is the company key, or posting:<id> for a blank or placeholder company', () => {
    expect(feedStackKey('p1', 'EPAM Systems, Inc.')).toBe('epam systems');
    expect(feedStackKey('p2', 'Unknown Company')).toBe('posting:p2');
    expect(feedStackKey('p3', '  ')).toBe('posting:p3');
    // A company key never holds a colon.
    expect(feedStackKey('p4', 'posting:p2')).toBe('posting p2');
  });
});

describe('feed counts', () => {
  it('saved, applied and hidden count the set timestamps of the user', () => {
    expect(feedCountWheres(USER)).toEqual({
      saved: {
        auth0_user_id: USER,
        ...NOT_PASTED_WHERE,
        saved_at: { not: null },
      },
      applied: {
        auth0_user_id: USER,
        ...NOT_PASTED_WHERE,
        applied_at: { not: null },
      },
      hidden: {
        auth0_user_id: USER,
        ...NOT_PASTED_WHERE,
        hidden_at: { not: null },
      },
    });
  });

  it('new: entered with the latest run and still in it, never seen, neither hidden nor applied', () => {
    const startedAt = daysAgo(1);
    expect(newCountWhere(USER, startedAt, 'run-latest')).toEqual({
      auth0_user_id: USER,
      ...NOT_PASTED_WHERE,
      last_run_id: 'run-latest',
      first_found_at: { gte: startedAt },
      seen_at: null,
      hidden_at: null,
      applied_at: null,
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
      ['applied', { applied_at: NOW }, RUN_STARTED, false],
      ['no finished run', {}, null, false],
    ])('%s', (_label, overrides, startedAt, expected) => {
      const row = {
        first_found_at: RUN_STARTED,
        seen_at: null,
        hidden_at: null,
        applied_at: null,
        ...overrides,
      };
      expect(isNewState(row, startedAt)).toBe(expected);
    });
  });

  describe('isStalePosting', () => {
    it.each<[string, Date | null, Date | null, boolean]>([
      ['posted today', NOW, null, false],
      ['no posted date', null, null, false],
      ['posted 31 days ago', daysAgo(31), null, false],
      ['posted 60 days ago', daysAgo(60), null, false],
      ['posted 90 days ago exactly', daysAgo(90), null, false],
      ['posted 91 days ago', daysAgo(91), null, true],
      ['expires tomorrow', NOW, daysAgo(-1), false],
      ['expires right now', NOW, NOW, false],
      ['expired yesterday', NOW, daysAgo(1), true],
      ['no posted date, expired yesterday', null, daysAgo(1), true],
    ])('%s', (_label, postedAt, expiresAt, expected) => {
      expect(
        isStalePosting({ posted_at: postedAt, expires_at: expiresAt }, NOW),
      ).toBe(expected);
    });
  });

  describe('eligibilityCondition', () => {
    it('is null without countries and without excludeWorldwide', () => {
      expect(eligibilityCondition(undefined, undefined)).toBeNull();
      expect(eligibilityCondition([], false)).toBeNull();
      expect(eligibilityCondition(undefined, undefined, true)).toBeNull();
    });

    it('adds unknown reach to the countries with includeUnknownReach', () => {
      expect(eligibilityCondition(['AR'], false, true)).toEqual({
        posting: {
          OR: [
            {
              remote_scope: 'restricted',
              location_restrictions: { hasSome: ['AR'] },
            },
            { remote_scope: 'worldwide' },
            { remote_scope: 'unknown' },
            { remote_scope: null, country: { in: ['AR'] } },
          ],
        },
      });
    });
  });

  describe('salaryMinInUsd', () => {
    const rates: Record<string, number> = {
      USD: 1,
      ARS: 1 / 1500,
      PLN: 1 / 4,
      EUR: 1.1,
      KWD: 1 / 0.3,
    };
    const usdPerUnitOf = (currency: string) => rates[currency] ?? null;

    it.each([
      [{ salaryMin: 100_000 }, 100_000],
      [
        { salaryMin: 100_000, salaryCurrency: 'USD', salaryPeriod: 'year' },
        100_000,
      ],
      [
        { salaryMin: 2_000_000, salaryCurrency: 'ARS', salaryPeriod: 'month' },
        16_000,
      ],
      [
        { salaryMin: 30_000, salaryCurrency: 'PLN', salaryPeriod: 'month' },
        90_000,
      ],
      [{ salaryMin: 120_000, salaryCurrency: 'PLN' }, 30_000],
      [
        { salaryMin: 50_000, salaryCurrency: 'EUR', salaryPeriod: 'year' },
        55_000,
      ],
      [{ salaryMin: 8_000, salaryPeriod: 'month' }, 96_000],
      // USD 2.4 billion a year: capped at the largest integer column value.
      [
        { salaryMin: 60_000_000, salaryCurrency: 'KWD', salaryPeriod: 'month' },
        2_147_483_647,
      ],
      [{ salaryMin: 1_000_000_000_000 }, 2_147_483_647],
    ] as Array<[Partial<FeedQueryDto>, number]>)(
      'converts %p to %p annual USD',
      (params, expected) => {
        expect(salaryMinInUsd(params, usdPerUnitOf)).toBe(expected);
      },
    );

    it('has nothing to convert without an amount', () => {
      expect(salaryMinInUsd({ salaryCurrency: 'ARS' }, usdPerUnitOf)).toBe(
        undefined,
      );
    });

    it('throws 400 UNKNOWN_CURRENCY for a currency with no rate', () => {
      let error: unknown;
      try {
        salaryMinInUsd({ salaryCurrency: 'ZZZ' }, usdPerUnitOf);
      } catch (caught) {
        error = caught;
      }

      expect((error as HttpException).getStatus()).toBe(400);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'UNKNOWN_CURRENCY',
        details: { currency: 'ZZZ' },
      });
    });

    it('is the amount the feed query compares', () => {
      const { where } = buildFeedQuery(
        { salaryMin: 2_000_000, salaryCurrency: 'ARS', salaryPeriod: 'month' },
        { userId: USER, now: NOW, salaryMinUsd: 16_000 },
      );

      expect(JSON.stringify(where)).toContain(
        '{"salary_max_usd":{"gte":16000}}',
      );
    });
  });

  describe('scoreOutdatedReason', () => {
    const current = {
      version: MATCH_SCORE_VERSION,
      model: 'fast-model',
      overall: 80,
      requirements: [
        { text: 'TypeScript', kind: 'must', met: true, evidence: 'Built APIs' },
      ],
      experience: null,
      role: null,
      summary: 'A strong fit.',
    };
    const scored: OutdatedRow = {
      match_score: current,
      match_scored_at: NOW,
      match_profile_fingerprint: 'fp-1',
      match_content_hash: 'hash-1',
      match_scorer_version: MATCH_SCORER_VERSION,
      custom_description: null,
      posting: {
        content_hash: 'hash-1',
        title: 'Engineer',
        company: 'Acme',
        source: 'greenhouse',
        external_id: 'job-1',
      },
    };
    const context = { fingerprint: 'fp-1' };
    const PASTED = 'The full description the user pasted. '.repeat(10);
    const pastedHash = jobContentHash({
      title: 'Engineer',
      company: 'Acme',
      description: PASTED,
    });

    it.each<[string, Partial<OutdatedRow>, string | null]>([
      ['same fingerprint, content and scorer', {}, null],
      ['profile changed', { match_profile_fingerprint: 'fp-0' }, 'profile'],
      ['no stored fingerprint', { match_profile_fingerprint: null }, 'profile'],
      [
        'posting content changed',
        { posting: { ...scored.posting, content_hash: 'hash-2' } },
        'description',
      ],
      [
        'content and profile changed: the content comes first',
        { match_profile_fingerprint: 'fp-0', match_content_hash: 'hash-0' },
        'description',
      ],
      [
        'not scored (even with other fields differing)',
        { match_score: null, match_profile_fingerprint: 'fp-0' },
        null,
      ],
      ['no scored time', { match_scored_at: null }, null],
      [
        'description pasted after scoring',
        { custom_description: PASTED },
        'description',
      ],
      [
        'scored with the pasted description',
        { custom_description: PASTED, match_content_hash: pastedHash },
        null,
      ],
      [
        'scored with the description pasted for a pasted posting (its hash holds the external id)',
        {
          custom_description: PASTED,
          posting: {
            ...scored.posting,
            source: MANUAL_POSTING_SOURCE,
            external_id: 'manual-ext-1',
          },
          match_content_hash: jobContentHash({
            title: 'Engineer',
            company: 'Acme',
            description: PASTED,
            source: MANUAL_POSTING_SOURCE,
            id: 'manual-ext-1',
          }),
        },
        null,
      ],
      [
        'pasted description changed since scoring',
        {
          custom_description: `${PASTED} Changed.`,
          match_content_hash: pastedHash,
        },
        'description',
      ],
      [
        'pasted description removed since scoring',
        { match_content_hash: pastedHash },
        'description',
      ],
      [
        'a score of the old scorer, whatever the fingerprint',
        { match_score: { overall: 80, fitInsight: 'Fit.' } },
        'scorer',
      ],
      [
        'an older version of the rules',
        { match_scorer_version: MATCH_SCORER_VERSION - 1 },
        'scorer',
      ],
      ['no scorer version', { match_scorer_version: null }, 'scorer'],
      [
        'old scorer and profile changed: the scorer comes first',
        { match_scorer_version: null, match_profile_fingerprint: 'fp-0' },
        'scorer',
      ],
      [
        'a score of the code scorer (format version 2)',
        { match_score: { ...current, version: 2 } },
        'scorer',
      ],
    ])('%s: %p', (_label, overrides, expected) => {
      expect(scoreOutdatedReason({ ...scored, ...overrides }, context)).toBe(
        expected,
      );
    });
  });
});
