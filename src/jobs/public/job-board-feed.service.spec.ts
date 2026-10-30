import { Prisma } from '@prisma/client';
import type { JobPosting } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { SalaryOptionsService } from '../dashboard/feed/salary-options.service';
import type { JobCacheService } from '../shared/cache/job-cache.service';
import { DeduplicationService } from '../shared/providers/deduplication.service';
import type { JobSearchService } from '../shared/services/job-search.service';
import {
  BOARD_BASE_MAX_ROWS,
  BOARD_LATEST_TTL_MS,
  BOARD_SEARCH_WAIT_MS,
  type BoardItemContext,
  JobBoardFeedService,
  latestJobsSql,
  toBoardFeedItem,
} from './job-board-feed.service';
import type { JobBoardWhereResolver } from './job-board-where.resolver';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-10-16T12:00:00.000Z');
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY);
const LONG = `${'Build accessible interfaces. '.repeat(40)}End.`;

function posting(overrides: Partial<JobPosting> = {}): JobPosting {
  return {
    id: 'p-1',
    source: 'ashby',
    external_id: 'ashby-1',
    title: 'Frontend Engineer',
    company: 'Acme',
    description: LONG,
    url: 'https://jobs.ashbyhq.com/acme/1',
    location: 'Remote',
    country: null,
    is_remote: true,
    employment_type: 'FULLTIME',
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_period: null,
    salary_min_usd: null,
    salary_max_usd: null,
    posted_at: daysAgo(3),
    expires_at: null,
    location_restrictions: [],
    timezone_restrictions: [],
    remote_scope: 'worldwide',
    seniority: 'mid',
    min_years_experience: null,
    description_complete: true,
    content_hash: 'hash-1',
    search_words: ['frontend', 'engineer'],
    first_seen_at: daysAgo(5),
    last_seen_at: daysAgo(30),
    created_at: daysAgo(5),
    updated_at: daysAgo(5),
    ...overrides,
  } as JobPosting;
}

describe('toBoardFeedItem', () => {
  const ctx = (
    overrides: Partial<BoardItemContext> = {},
  ): BoardItemContext => ({
    now: NOW,
    snippet: true,
    listingTerms: (source) => ({
      attributionName: source === 'himalayas' ? 'Himalayas' : null,
      syndicationAllowed: false,
    }),
    requirements: new Map(),
    boardSeenAt: new Map(),
    ...overrides,
  });

  it('has a neutral state, no match, and the seen time of the board that read it', () => {
    const item = toBoardFeedItem(
      posting(),
      ctx({ boardSeenAt: new Map([['p-1', daysAgo(1)]]) }),
    );

    expect(item).toEqual({
      postingId: 'p-1',
      job: expect.objectContaining({
        id: 'ashby-1',
        source: 'ashby',
        title: 'Frontend Engineer',
        syndicationAllowed: false,
      }),
      state: {
        firstFoundAt: daysAgo(5).toISOString(),
        lastFoundAt: daysAgo(1).toISOString(),
        seenAt: null,
        savedAt: null,
        hiddenAt: null,
        appliedAt: null,
        tailoredCvId: null,
        hasCustomDescription: false,
      },
      isNew: false,
      isStale: false,
      match: null,
      scoreOutdated: false,
      outdatedReason: null,
      scorable: true,
      requirements: null,
      scoring: null,
      scoringRunId: null,
    });
    expect(item.job.description.length).toBeLessThan(LONG.length);
  });

  it('is not stale when nothing has seen it for 15 days: only its age and expiry make it stale', () => {
    const item = toBoardFeedItem(
      posting(),
      ctx({ boardSeenAt: new Map([['p-1', daysAgo(15)]]) }),
    );

    expect(item.isStale).toBe(false);
    expect(item.state.lastFoundAt).toBe(daysAgo(15).toISOString());
  });

  it('is stale when posted more than 90 days ago or past its expiry', () => {
    expect(
      toBoardFeedItem(posting({ posted_at: daysAgo(91) }), ctx()).isStale,
    ).toBe(true);
    expect(
      toBoardFeedItem(posting({ expires_at: daysAgo(1) }), ctx()).isStale,
    ).toBe(true);
  });

  it('uses last_seen_at when it is later than the board read, the full text for the detail, and the cached skills', () => {
    const item = toBoardFeedItem(
      posting({ last_seen_at: daysAgo(2) }),
      ctx({
        snippet: false,
        boardSeenAt: new Map([['p-1', daysAgo(9)]]),
        requirements: new Map([
          [
            'hash-1',
            {
              requirements: {
                mustHaveSkills: ['React'],
                niceToHaveSkills: ['Go'],
                minYearsExperience: 3,
                seniorityLevel: 'mid',
                modelUsed: 'model-a',
              },
            } as never,
          ],
        ]),
      }),
    );

    expect(item.state.lastFoundAt).toBe(daysAgo(2).toISOString());
    expect(item.job.description).toBe(LONG);
    expect(item.requirements).toEqual({
      mustHaveSkills: ['React'],
      niceToHaveSkills: ['Go'],
      minYearsExperience: 3,
      seniority: 'mid',
    });
  });

  it('is not scorable when the posting is only an excerpt', () => {
    expect(
      toBoardFeedItem(
        posting({ source: 'careerjet', description_complete: false }),
        ctx(),
      ).scorable,
    ).toBe(false);
  });
});

describe('latestJobsSql', () => {
  it('reads the public sources newest first by the index expression, at most 2,001 (one to tell more match)', () => {
    const sql = latestJobsSql(['ashby', 'careerjet']);
    const text = sql.text.replace(/\s+/g, ' ');

    expect(text).toContain('WHERE p.source = ANY($1::text[])');
    expect(text).toContain("AND p.description <> ''");
    expect(text).toContain(
      'AND (p.expires_at IS NULL OR p.expires_at > now())',
    );
    expect(text).not.toContain('board_listings');
    expect(text).toContain(
      'ORDER BY coalesce(p.posted_at, p.first_seen_at) DESC, p.id LIMIT $',
    );
    expect(sql.values[0]).toEqual(['ashby', 'careerjet']);
    expect(sql.values[sql.values.length - 1]).toBe(BOARD_BASE_MAX_ROWS + 1);
    expect(BOARD_BASE_MAX_ROWS).toBe(2000);
  });

  it('has no posting age or seen rule: no date is bound', () => {
    const sql = latestJobsSql(['ashby']);
    const where = sql.text.replace(/\s+/g, ' ').split(' ORDER BY ')[0];

    expect(where).not.toContain('posted_at');
    expect(where).not.toContain('first_seen_at');
    expect(sql.values.filter((value) => value instanceof Date)).toEqual([]);
  });
});

describe('JobBoardFeedService', () => {
  type Row = Record<string, unknown> & { id: string };
  let latestRows: Row[];
  let prisma: {
    $queryRaw: jest.Mock;
    jobPosting: { findMany: jest.Mock; findUnique: jest.Mock };
  };
  let search: {
    getPublicBoardSources: jest.Mock;
    getListingTerms: jest.Mock;
    gather?: jest.Mock;
  };
  let where: { resolve: jest.Mock };
  let service: JobBoardFeedService;

  const latest = (id: string, overrides: Partial<Row> = {}): Row => ({
    id,
    source: 'ashby',
    external_id: `ext-${id}`,
    url: `https://jobs.example/${id}`,
    title: `Title ${id}`,
    company: `Company ${id}`,
    is_remote: false,
    remote_scope: null,
    location_restrictions: [],
    ...overrides,
  });

  beforeEach(() => {
    latestRows = [latest('a'), latest('b'), latest('c')];
    prisma = {
      // boardSeenAt is a tagged template (strings first); the latest-jobs
      // read passes one Prisma.Sql.
      $queryRaw: jest.fn((sql: Prisma.Sql | TemplateStringsArray) =>
        Promise.resolve('text' in sql ? latestRows : []),
      ),
      jobPosting: {
        findMany: jest.fn((args: { where: { id?: { in: string[] } } }) =>
          Promise.resolve(
            (args.where.id?.in ?? []).map((id) =>
              posting({ id, first_seen_at: daysAgo(1), posted_at: null }),
            ),
          ),
        ),
        findUnique: jest.fn(),
      },
    };
    search = {
      getPublicBoardSources: jest.fn(() => ['ashby', 'careerjet']),
      getListingTerms: jest.fn(() => ({
        attributionName: null,
        syndicationAllowed: false,
      })),
    };
    where = {
      resolve: jest.fn((ids: string[]) => Promise.resolve({ id: { in: ids } })),
    };
    service = new JobBoardFeedService(
      prisma as unknown as PrismaService,
      search as unknown as JobSearchService,
      new DeduplicationService(),
      {
        getByHashes: jest.fn(() => Promise.resolve(new Map())),
      } as unknown as JobCacheService,
      where as unknown as JobBoardWhereResolver,
      { optionsFor: jest.fn() } as unknown as SalaryOptionsService,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const latestReads = () =>
    prisma.$queryRaw.mock.calls.filter(
      ([sql]: [Prisma.Sql | TemplateStringsArray]) =>
        'text' in sql &&
        sql.text.includes(
          'ORDER BY coalesce(p.posted_at, p.first_seen_at) DESC',
        ),
    );

  it('reads the latest jobs of the public-board sources once per minute per instance', async () => {
    jest.useFakeTimers({ now: NOW });

    await service.getFeed({});
    await service.getFacets({});
    jest.setSystemTime(NOW.getTime() + BOARD_LATEST_TTL_MS - 1);
    await service.getFeed({});
    expect(latestReads()).toHaveLength(1);
    expect(latestReads()[0][0].values[0]).toEqual(['ashby', 'careerjet']);

    jest.setSystemTime(NOW.getTime() + BOARD_LATEST_TTL_MS);
    await service.getFeed({});
    expect(latestReads()).toHaveLength(2);
  });

  it('does not keep a failed read', async () => {
    prisma.$queryRaw.mockRejectedValueOnce(new Error('connection lost'));

    await expect(service.getFeed({})).rejects.toThrow('connection lost');
    await expect(service.getFeed({})).resolves.toMatchObject({ total: 3 });
  });

  it('drops cross-site duplicates and keeps the read order', async () => {
    latestRows = [
      latest('a', { company: 'Globex', title: 'Engineer', is_remote: true }),
      latest('b'),
      latest('c', {
        source: 'himalayas',
        company: 'Globex',
        title: 'Engineer',
        is_remote: true,
      }),
      latest('d'),
    ];

    await service.getFeed({});

    expect(where.resolve.mock.calls[0][0]).toEqual(['a', 'b', 'd']);
  });

  it('gives the import the ids in board order with the copies merged into each, and the feed only the ids', async () => {
    latestRows = [
      latest('a', { company: 'Globex', title: 'Engineer', is_remote: true }),
      latest('b'),
      latest('c', {
        source: 'himalayas',
        company: 'Globex',
        title: 'Engineer',
        is_remote: true,
      }),
      latest('d'),
    ];

    await expect(service.orderedIds({}, undefined, 10)).resolves.toEqual({
      ids: ['a', 'b', 'd'],
      copies: { a: ['c'] },
    });
    await expect(service.orderedIds({}, undefined, 1)).resolves.toEqual({
      ids: ['a'],
      copies: { a: ['c'] },
    });
    await expect(service.getFeed({})).resolves.toMatchObject({
      total: 3,
      baseTotal: 3,
    });
  });

  it('answers with no counts and a settled search', async () => {
    const feed = await service.getFeed({});

    expect(feed).not.toHaveProperty('counts');
    expect(feed.search).toEqual({
      pending: false,
      degraded: false,
      unavailable: false,
    });
    expect(feed.baseCapped).toBe(false);
    expect(feed.baseTotal).toBe(3);
  });

  const rowsOf = (count: number): Row[] =>
    Array.from({ length: count }, (_, index) => latest(`j${index}`));

  it('is not capped at exactly 2,000 latest jobs: all of them are the base', async () => {
    latestRows = rowsOf(BOARD_BASE_MAX_ROWS);

    const feed = await service.getFeed({});

    expect(where.resolve.mock.calls[0][0]).toHaveLength(BOARD_BASE_MAX_ROWS);
    expect(feed).toMatchObject({
      baseCapped: false,
      baseTotal: BOARD_BASE_MAX_ROWS,
    });
  });

  it('is capped when the read brings a 2,001st row, which it never lists', async () => {
    latestRows = rowsOf(BOARD_BASE_MAX_ROWS + 1);

    const feed = await service.getFeed({});

    const base = where.resolve.mock.calls[0][0] as string[];
    expect(base).toHaveLength(BOARD_BASE_MAX_ROWS);
    expect(base).not.toContain(`j${BOARD_BASE_MAX_ROWS}`);
    expect(feed).toMatchObject({
      baseCapped: true,
      baseTotal: BOARD_BASE_MAX_ROWS,
    });
  });

  it('counts the base after duplicates are dropped, and keeps it capped by the rows read', async () => {
    latestRows = rowsOf(BOARD_BASE_MAX_ROWS + 1);
    // Two of the first 2,000 are one job on two sites: the base holds 1,999.
    const twin = { company: 'Globex', title: 'Engineer', is_remote: true };
    latestRows[0] = latest('j0', twin);
    latestRows[1] = latest('j1', { ...twin, source: 'himalayas' });

    const feed = await service.getFeed({});

    expect(where.resolve.mock.calls[0][0]).toHaveLength(
      BOARD_BASE_MAX_ROWS - 1,
    );
    expect(feed).toMatchObject({
      baseCapped: true,
      baseTotal: BOARD_BASE_MAX_ROWS - 1,
    });
  });

  describe('a search (words, maybe Locations)', () => {
    const client = { ip: '198.51.100.9', userAgent: 'Mozilla/5.0 (visitor)' };

    beforeEach(() => {
      search.gather = jest.fn(() =>
        Promise.resolve({
          ids: ['c', 'a', 'b'],
          copies: { a: ['a-copy'] },
          pending: true,
          degraded: false,
          unavailable: false,
        }),
      );
    });

    it('gathers each word once per Location for 3 s, with the end user, and pages over what it found', async () => {
      const feed = await service.getFeed(
        { q: ['react', 'vue'], where: ['AR', 'BR'], remote: true },
        client,
      );

      expect(search.gather).toHaveBeenCalledWith(
        [
          { query: 'react', filters: { remote: true, country: 'AR' } },
          { query: 'react', filters: { remote: true, country: 'BR' } },
          { query: 'vue', filters: { remote: true, country: 'AR' } },
          { query: 'vue', filters: { remote: true, country: 'BR' } },
        ],
        {
          waitMs: BOARD_SEARCH_WAIT_MS,
          client,
          maxIds: BOARD_BASE_MAX_ROWS + 1,
        },
      );
      expect(BOARD_SEARCH_WAIT_MS).toBe(3000);
      expect(where.resolve.mock.calls[0][0]).toEqual(['c', 'a', 'b']);
      expect(feed.search).toEqual({
        pending: true,
        degraded: false,
        unavailable: false,
      });
      expect(latestReads()).toHaveLength(0);
    });

    it('says the base is capped when the search found more than 2,000 jobs, keeping the first 2,000, and not at exactly 2,000', async () => {
      const ids = (count: number) =>
        Array.from({ length: count }, (_, index) => `s${index}`);
      const found = (count: number) => ({
        ids: ids(count),
        copies: {},
        pending: false,
        degraded: false,
        unavailable: false,
      });
      search.gather = jest
        .fn()
        .mockResolvedValueOnce(found(BOARD_BASE_MAX_ROWS + 1))
        .mockResolvedValueOnce(found(BOARD_BASE_MAX_ROWS));

      await expect(service.getFeed({ q: ['react'] })).resolves.toMatchObject({
        baseCapped: true,
        baseTotal: BOARD_BASE_MAX_ROWS,
      });
      expect(where.resolve.mock.calls[0][0]).toEqual(ids(BOARD_BASE_MAX_ROWS));
      await expect(service.getFeed({ q: ['react'] })).resolves.toMatchObject({
        baseCapped: false,
        baseTotal: BOARD_BASE_MAX_ROWS,
      });
    });

    it("gives the import the search's copies of the ids it returns only", async () => {
      const query = { q: ['react'], sort: 'relevance' as const };

      await expect(service.orderedIds(query, client, 2)).resolves.toEqual({
        ids: ['c', 'a'],
        copies: { a: ['a-copy'] },
      });
      await expect(service.orderedIds(query, client, 1)).resolves.toEqual({
        ids: ['c'],
        copies: {},
      });
    });

    it('searches once with no country without Locations, and without the end user when there is none', async () => {
      await service.getFeed({ q: ['react'] });

      expect(search.gather).toHaveBeenCalledWith([{ query: 'react' }], {
        waitMs: BOARD_SEARCH_WAIT_MS,
        client: undefined,
        maxIds: BOARD_BASE_MAX_ROWS + 1,
      });
    });

    it('orders relevance by the gather order, and found by date', async () => {
      prisma.jobPosting.findMany.mockImplementation(
        (args: { where: { id?: { in: string[] } } }) =>
          Promise.resolve(
            (args.where.id?.in ?? []).map((id) =>
              posting({
                id,
                first_seen_at: daysAgo(1),
                posted_at: daysAgo({ a: 1, b: 2, c: 3 }[id] ?? 9),
              }),
            ),
          ),
      );

      const relevance = await service.getFeed({
        q: ['react'],
        sort: 'relevance',
      });
      const found = await service.getFeed({ q: ['react'] });

      expect(relevance.items.map((item) => item.postingId)).toEqual([
        'c',
        'a',
        'b',
      ]);
      expect(found.items.map((item) => item.postingId)).toEqual([
        'a',
        'b',
        'c',
      ]);
    });

    it('counts the facets over what the search found', async () => {
      await service.getFacets({ q: ['react'], where: ['AR'] }, client);

      expect(search.gather).toHaveBeenCalledWith(
        [{ query: 'react', filters: { country: 'AR' } }],
        {
          waitMs: BOARD_SEARCH_WAIT_MS,
          client,
          maxIds: BOARD_BASE_MAX_ROWS + 1,
        },
      );
      expect(prisma.jobPosting.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: ['c', 'a', 'b'] }, description: { not: '' } },
        }),
      );
    });

    it('counts the facets over the feed base for the same params, remote included', async () => {
      const params = { q: ['react'], where: ['AR'], remote: true };

      await service.getFeed(params, client);
      await service.getFacets(params, client);

      expect(search.gather).toHaveBeenCalledTimes(2);
      expect(search.gather?.mock.calls[1]).toEqual(
        search.gather?.mock.calls[0],
      );
      expect(search.gather?.mock.calls[1][0]).toEqual([
        { query: 'react', filters: { remote: true, country: 'AR' } },
      ]);
    });
  });

  describe('getPosting', () => {
    it.each([
      ['missing', null],
      [
        'of a source that is not on the public board',
        posting({ source: 'theirstack' }),
      ],
      ['still waiting for its text', posting({ description: '' })],
    ])('answers 404 JOB_NOT_FOUND for a posting %s', async (_label, row) => {
      prisma.jobPosting.findUnique.mockResolvedValue(row);

      await expect(service.getPosting('p-1')).rejects.toMatchObject({
        response: { code: 'JOB_NOT_FOUND' },
      });
    });

    it('answers a public-board posting with its full text', async () => {
      prisma.jobPosting.findUnique.mockResolvedValue(posting());

      const { item } = await service.getPosting('p-1');

      expect(item.postingId).toBe('p-1');
      expect(item.job.description).toBe(LONG);
    });
  });
});
