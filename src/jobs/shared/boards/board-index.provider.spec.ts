import { Test } from '@nestjs/testing';
import { type JobPosting, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import type {
  ProviderPage,
  ProviderPageOptions,
} from '../../interfaces/job-provider.interface';
import { providerTraits } from '../../interfaces/job-provider.interface';
import type { SearchQuery } from '../../types/job.types';
import { JobProviderError } from '../errors/job-errors';
import { postingToListing } from '../postings/posting.mapper';
import { AshbyProvider } from '../providers/ats/ashby.provider';
import { GreenhouseProvider } from '../providers/ats/greenhouse.provider';
import { LeverProvider } from '../providers/ats/lever.provider';
import { SmartRecruitersProvider } from '../providers/ats/smartrecruiters.provider';
import { BoardIndexProvider } from './board-index.provider';
import {
  BOARD_INDEX_WARM_CACHE_MS,
  BoardIndexSearchService,
} from './board-index-search.service';

const mockWarn = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: jest.fn(),
    warn: mockWarn,
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  })),
}));

const T0 = new Date('2026-10-16T12:00:00Z').getTime();
const DAY = 24 * 60 * 60 * 1000;

/** A board provider whose live path is a mock. */
class TestProvider extends BoardIndexProvider {
  readonly source = 'greenhouse' as const;
  readonly live = jest.fn(
    (_query: SearchQuery, _options: ProviderPageOptions) =>
      Promise.resolve<ProviderPage>({
        listings: [],
        hasMore: false,
      }),
  );

  constructor(index: BoardIndexSearchService) {
    super(index);
  }

  protected liveSearchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    return this.live(query, options);
  }
}

/** A stored board posting, as the index search returns it. */
function row(id: string, more: Partial<JobPosting> = {}): JobPosting {
  const at = new Date(T0 - DAY);
  return {
    id: `posting-${id}`,
    source: 'greenhouse',
    external_id: id,
    title: `Engineer ${id}`,
    company: 'Acme',
    description: `Text of ${id}`,
    description_complete: true,
    url: `https://jobs.example/${id}`,
    location: 'Buenos Aires',
    is_remote: false,
    employment_type: 'FULLTIME',
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_min_usd: null,
    salary_max_usd: null,
    salary_period: null,
    posted_at: at,
    seniority: 'mid',
    min_years_experience: null,
    country: 'AR',
    location_restrictions: [],
    timezone_restrictions: [],
    remote_scope: null,
    expires_at: null,
    content_hash: `hash-${id}`,
    search_words: ['engineer', id],
    first_seen_at: at,
    last_seen_at: at,
    created_at: at,
    updated_at: at,
    ...more,
  };
}

/** A search service over a mocked database: the warm read, then the search. */
function setup(warm: boolean | Error = true) {
  const queryRaw = jest.fn(
    (sql: TemplateStringsArray | Prisma.Sql): Promise<unknown[]> => {
      const text = 'sql' in sql ? sql.sql : sql.join('?');
      if (text.includes('board_index_sites')) {
        return warm instanceof Error
          ? Promise.reject(warm)
          : Promise.resolve([{ warm }]);
      }
      return Promise.resolve([row('1')]);
    },
  );
  const executeRaw = jest.fn((sql: TemplateStringsArray) => ({
    executed: sql.join('?'),
  }));
  // A batch transaction: its statements, already made, settle in order.
  const transaction = jest.fn((statements: unknown[]) =>
    Promise.all(statements),
  );
  const index = new BoardIndexSearchService({
    $queryRaw: queryRaw,
    $executeRaw: executeRaw,
    $transaction: transaction,
  } as unknown as PrismaService);
  const provider = new TestProvider(index);
  /** The search statements run, as Prisma.Sql. */
  const searches = () =>
    queryRaw.mock.calls
      .map(([sql]) => sql)
      .filter((sql): sql is Prisma.Sql => 'sql' in sql);
  const warmReads = () =>
    queryRaw.mock.calls.filter(([sql]) => !('sql' in sql)).length;
  return {
    queryRaw,
    executeRaw,
    transaction,
    index,
    provider,
    searches,
    warmReads,
  };
}

describe('BoardIndexProvider', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('declares the traits of the four board providers', () => {
    const { provider } = setup();

    expect(providerTraits(provider)).toEqual({
      searchFilters: ['country', 'remote'],
      queryLogTtlMs: undefined,
      attributionName: null,
      syndicationAllowed: false,
      publicBoard: true,
      metered: false,
      requiresClient: false,
      defaultSalaryCurrency: undefined,
      looseSearch: false,
      paging: { pageSize: 60, maxPages: 3 },
    });
  });

  it('is what the four board providers are, each given the index by Nest', async () => {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ warm: true }])
      .mockResolvedValue([]);
    const moduleRef = await Test.createTestingModule({
      providers: [
        {
          provide: PrismaService,
          useValue: {
            $queryRaw: queryRaw,
            $executeRaw: jest.fn(),
            $transaction: (statements: unknown[]) => Promise.all(statements),
          },
        },
        BoardIndexSearchService,
        GreenhouseProvider,
        LeverProvider,
        AshbyProvider,
        SmartRecruitersProvider,
      ],
    }).compile();

    const providers = [
      GreenhouseProvider,
      LeverProvider,
      AshbyProvider,
      SmartRecruitersProvider,
    ].map((token) => moduleRef.get<BoardIndexProvider>(token));
    for (const provider of providers) {
      expect(provider).toBeInstanceOf(BoardIndexProvider);
    }
    // Greenhouse answers from the index the module gave it (warm, no hit).
    await expect(
      providers[0].searchPage({ query: 'engineer' }, { page: 1 }),
    ).resolves.toEqual({
      listings: [],
      postings: [],
      hasMore: false,
      newestPostedAt: undefined,
    });
    expect(queryRaw).toHaveBeenCalledTimes(2);
    await moduleRef.close();
  });

  it('has no single-job endpoint', async () => {
    await expect(setup().provider.getJob()).resolves.toBeNull();
  });

  it('does not search a query without words', () => {
    const { provider } = setup();

    expect(provider.canSearch({ query: ' - / ' })).toBe(false);
    expect(provider.canSearch({ query: 'エンジニア' })).toBe(false);
    expect(provider.canSearch({ query: 'c++' })).toBe(true);
  });

  describe('the warm switch', () => {
    it('answers from the index once the site is warm', async () => {
      const { provider, searches } = setup(true);

      const page = await provider.searchPage(
        { query: 'engineer' },
        { page: 1 },
      );

      expect(provider.live).not.toHaveBeenCalled();
      expect(searches()).toHaveLength(1);
      expect(page.listings.map((listing) => listing.id)).toEqual(['1']);
    });

    it('answers from the live path while the site is not warm, or search is disabled', async () => {
      const { provider, searches } = setup(false);

      await provider.searchPage({ query: 'engineer' }, { page: 2 });

      expect(provider.live).toHaveBeenCalledWith(
        { query: 'engineer' },
        { page: 2 },
      );
      expect(searches()).toEqual([]);
    });

    it('reads the warm state once a minute per instance', async () => {
      const { provider, warmReads } = setup(true);

      await provider.search({ query: 'engineer' });
      jest.setSystemTime(T0 + BOARD_INDEX_WARM_CACHE_MS - 1);
      await provider.search({ query: 'designer' });
      expect(warmReads()).toBe(1);

      jest.setSystemTime(T0 + BOARD_INDEX_WARM_CACHE_MS);
      await provider.search({ query: 'engineer' });
      expect(warmReads()).toBe(2);
    });

    it('answers from the live path when the warm state cannot be read, warns, and reads it again next time', async () => {
      // The web service deployed before `prisma migrate deploy`.
      const { provider, warmReads, searches } = setup(
        new Prisma.PrismaClientKnownRequestError(
          'The table `user_content.board_index_sites` does not exist in the current database.',
          { code: 'P2021', clientVersion: '6.19.0' },
        ),
      );

      await expect(
        provider.searchPage({ query: 'engineer' }, { page: 1 }),
      ).resolves.toEqual({ listings: [], hasMore: false });
      expect(provider.live).toHaveBeenCalledWith(
        { query: 'engineer' },
        { page: 1 },
      );
      expect(mockWarn).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledWith(
        'Board index greenhouse: could not read the warm state, so the live path answers: The table `user_content.board_index_sites` does not exist in the current database.',
      );

      // Not kept for the minute: the next search reads it again.
      await provider.search({ query: 'engineer' });
      expect(warmReads()).toBe(2);
      expect(mockWarn).toHaveBeenCalledTimes(2);
      expect(provider.live).toHaveBeenCalledTimes(2);
      expect(searches()).toEqual([]);
    });

    it('warns once for a failed warm read that two searches share', async () => {
      const { provider, warmReads } = setup(new Error('connection refused'));

      await Promise.all([
        provider.searchPage({ query: 'engineer' }, { page: 1 }),
        provider.searchPage({ query: 'designer' }, { page: 1 }),
      ]);

      expect(warmReads()).toBe(1);
      expect(mockWarn).toHaveBeenCalledTimes(1);
      expect(provider.live).toHaveBeenCalledTimes(2);
    });
  });

  describe('the index search', () => {
    it('binds the site, the query words, the filters, the cutoff and the page', async () => {
      const { index, searches } = setup(true);

      await index.searchPage(
        'greenhouse',
        {
          query: 'Front End',
          filters: { country: 'ar', remote: true },
        },
        { page: 2 },
      );

      const [sql] = searches();
      expect(sql.values).toEqual(
        expect.arrayContaining([
          'greenhouse',
          ['front', 'frontend'],
          ['end', 'frontend'],
          'AR',
          new Date(T0 - 30 * DAY),
          121,
          61,
          60,
        ]),
      );
      expect(sql.sql).toContain('p.is_remote AND');
      expect(sql.sql).not.toMatch(/'AR'|frontend/);
    });

    it('answers 60 a page and says when more follow, newest date first', async () => {
      const { index, queryRaw } = setup(true);
      const rows = Array.from({ length: 61 }, (_, n) =>
        row(String(n), { posted_at: new Date(T0 - (n + 1) * 60_000) }),
      );
      queryRaw.mockImplementation((sql: TemplateStringsArray | Prisma.Sql) =>
        Promise.resolve('sql' in sql ? rows : [{ warm: true }]),
      );

      const page = await index.searchPage(
        'greenhouse',
        { query: 'engineer' },
        { page: 1 },
      );

      expect(page?.listings).toHaveLength(60);
      expect(page?.hasMore).toBe(true);
      expect(page?.newestPostedAt).toEqual(new Date(T0 - 60_000));

      queryRaw.mockImplementation((sql: TemplateStringsArray | Prisma.Sql) =>
        Promise.resolve('sql' in sql ? rows.slice(0, 60) : [{ warm: true }]),
      );
      expect(
        await index.searchPage('greenhouse', { query: 'x' }, { page: 3 }),
      ).toMatchObject({ hasMore: false });
    });

    it('plans every search for its own values: SET LOCAL plan_cache_mode, then the query, in one transaction', async () => {
      const { index, queryRaw, executeRaw, transaction } = setup(true);

      await index.searchPage('greenhouse', { query: 'kotlin' }, { page: 1 });

      expect(transaction).toHaveBeenCalledTimes(1);
      const [statements] = transaction.mock.calls[0];
      expect(statements).toHaveLength(2);
      expect(executeRaw).toHaveBeenCalledTimes(1);
      expect(executeRaw.mock.calls[0][0].join('?')).toBe(
        'SET LOCAL plan_cache_mode = force_custom_plan',
      );
      expect(statements[0]).toBe(executeRaw.mock.results[0].value);
      const search = queryRaw.mock.calls.findIndex(([sql]) => 'sql' in sql);
      expect(statements[1]).toBe(queryRaw.mock.results[search].value);
    });

    it('fails as http when the search transaction fails', async () => {
      const { index, transaction } = setup(true);
      transaction.mockRejectedValueOnce(new Error('canceling statement'));

      await expect(
        index.searchPage('greenhouse', { query: 'engineer' }, { page: 1 }),
      ).rejects.toMatchObject({
        constructor: JobProviderError,
        kind: 'http',
        provider: 'greenhouse',
      });
    });

    it('finds nothing for a query without words, without a search', async () => {
      const { index, searches } = setup(true);

      expect(
        await index.searchPage('greenhouse', { query: ' / ' }, { page: 1 }),
      ).toEqual({ listings: [], hasMore: false });
      expect(searches()).toEqual([]);
    });

    it('searches whatever the warm state says only for the dry run', async () => {
      const { index, searches, warmReads } = setup(false);

      expect(
        await index.searchPage(
          'greenhouse',
          { query: 'engineer' },
          { page: 1 },
        ),
      ).toBeNull();
      const page = await index.searchPage(
        'greenhouse',
        { query: 'engineer' },
        { page: 1, dryRunIgnoresWarmState: true },
      );

      expect(page?.listings).toHaveLength(1);
      expect(searches()).toHaveLength(1);
      expect(warmReads()).toBe(1);
    });
  });

  describe('the page', () => {
    it('carries the stored postings and their listings, with nothing copied', async () => {
      const { index, queryRaw } = setup(true);
      const rows = [
        row('1', { company: 'Own Brand', posted_at: new Date(T0 - 60_000) }),
        row('2', {
          is_remote: true,
          remote_scope: 'restricted',
          location_restrictions: ['AR', 'BR'],
          country: null,
          salary_min: 50_000,
          salary_currency: 'USD',
          salary_min_usd: 50_000,
        }),
      ];
      queryRaw.mockImplementation((sql: TemplateStringsArray | Prisma.Sql) =>
        Promise.resolve('sql' in sql ? rows : [{ warm: true }]),
      );

      const page = await index.searchPage(
        'greenhouse',
        { query: 'engineer' },
        { page: 1 },
      );

      expect(page?.postings).toEqual(rows);
      expect(page?.listings).toEqual(rows.map(postingToListing));
      expect(page?.listings[0].company).toBe('Own Brand');
      expect(page?.newestPostedAt).toEqual(new Date(T0 - 60_000));
    });
  });
});
