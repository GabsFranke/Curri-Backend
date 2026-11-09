import type { JobPosting, ProviderQueryFetch } from '@prisma/client';
import {
  DEFAULT_MAX_PAGES_PER_QUERY,
  GATHER_UNLOGGED_MAX_KEPT,
  GATHER_UNLOGGED_REUSE_MS,
  JobSearchService,
  PARTIAL_RESULTS_INTERVAL_MS,
  PROVIDER_BUDGET_MAX_CALLS,
  PROVIDER_BUDGET_MAX_USERS,
  PROVIDER_BUDGET_WINDOW_MS,
  locationFilters,
  searchesPerLocation,
} from './job-search.service';
import { DeduplicationService } from '../providers/deduplication.service';
import { ProviderRegistry } from '../providers/provider-registry';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderPage,
  ProviderPageOptions,
} from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';
import {
  DEFAULT_PAGE_SIZE,
  FetchPostingsResult,
  JobSearchOptions,
  MAX_PAGE_SIZE,
} from '../../types/job-search.types';
import {
  JobProviderError,
  ProviderBudgetExceededError,
  UnknownJobSourceError,
} from '../errors/job-errors';
import { jobContentHash } from '../extraction/requirement-extractor.service';
import { JobPostingsService } from '../postings/job-postings.service';
import {
  DEFAULT_MAX_POSTING_AGE_DAYS,
  QUERY_LOG_TTL_MS,
} from '../postings/posting.constants';
import {
  type PostingData,
  listingToPostingData,
  postingToListing,
} from '../postings/posting.mapper';
import {
  ProviderQueryLogService,
  PARTIAL_FILTER_KEY_SUFFIX,
} from '../postings/provider-query-log.service';
import { JobvenProvider } from '../providers/jobven.provider';
import { BingJobsProvider } from '../providers/openwebninja/bing-jobs.provider';
import { GlassdoorProvider } from '../providers/openwebninja/glassdoor.provider';
import { GoogleJobsProvider } from '../providers/openwebninja/google-jobs.provider';
import { IndeedProvider } from '../providers/openwebninja/indeed.provider';
import { LinkedInProvider } from '../providers/openwebninja/linkedin.provider';
import { MonsterProvider } from '../providers/openwebninja/monster.provider';
import { ZipRecruiterProvider } from '../providers/openwebninja/ziprecruiter.provider';
import { ReedProvider } from '../providers/reed.provider';
import { SerpApiProvider } from '../providers/serpapi.provider';
import { TheirStackProvider } from '../providers/theirstack.provider';

// Suppress winston output from the real ProviderRegistry / DeduplicationService,
// which construct their own loggers internally.
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: jest.fn(),
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  })),
}));

/** The options every provider call gets: its abort signal and deadline. */
const CALL_OPTIONS = {
  signal: expect.any(AbortSignal),
  deadline: expect.any(Number),
};

function makeLogger() {
  return {
    warn: jest.fn(),
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  };
}

/** The date `days` days before now. */
function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

/** A listing posted a day ago (within the max age), with overrides. */
function listing(overrides: Partial<JobListing> = {}): JobListing {
  return {
    id: 'job-1',
    title: 'Software Engineer',
    company: 'ACME Corp',
    description: 'Build things',
    url: 'https://example.com/jobs/1',
    location: 'Berlin, Germany',
    postedDate: daysAgo(1),
    source: 'provider-a',
    ...overrides,
  };
}

type PostingKeyWhere = {
  source_external_id: { source: string; external_id: string };
};
type FetchKey = { source: string; query_key: string; filter_key: string };

/**
 * In-memory stand-in for the `jobPosting` and `providerQueryFetch` models.
 * Rows are copied in and out, as a database would, so a row a test holds is
 * never changed by a later write.
 */
class FakePostingsDb {
  readonly postings: JobPosting[] = [];
  readonly fetches: ProviderQueryFetch[] = [];
  private seq = 0;

  readonly jobPosting = {
    upsert: jest.fn(
      async (args: {
        where: PostingKeyWhere;
        create: PostingData;
        update: Partial<PostingData>;
      }): Promise<JobPosting> => {
        const existing = this.findPosting(args.where);
        const now = new Date();
        if (existing) {
          // Like Prisma, an undefined field is not written.
          const update = Object.fromEntries(
            Object.entries(args.update).filter(
              ([, value]) => value !== undefined,
            ),
          );
          Object.assign(existing, update, { updated_at: now });
          return { ...existing };
        }
        const row: JobPosting = {
          id: `posting-${++this.seq}`,
          first_seen_at: now,
          created_at: now,
          updated_at: now,
          ...args.create,
          salary_min_usd: args.create.salary_min_usd ?? null,
          salary_max_usd: args.create.salary_max_usd ?? null,
        };
        this.postings.push(row);
        return { ...row };
      },
    ),
    findMany: jest.fn(async (args: { where: { id: { in: string[] } } }) =>
      // Newest first, so callers cannot rely on the store's order.
      this.postings
        .filter((row) => args.where.id.in.includes(row.id))
        .reverse()
        .map((row) => ({ ...row })),
    ),
    findUnique: jest.fn(async (args: { where: PostingKeyWhere }) => {
      const row = this.findPosting(args.where);
      return row ? { ...row } : null;
    }),
  };

  readonly providerQueryFetch = {
    findUnique: jest.fn(
      async (args: { where: { source_query_key_filter_key: FetchKey } }) => {
        const row = this.findFetch(args.where.source_query_key_filter_key);
        return row ? { ...row, posting_ids: [...row.posting_ids] } : null;
      },
    ),
    upsert: jest.fn(
      async (args: {
        where: { source_query_key_filter_key: FetchKey };
        create: FetchKey & { posting_ids: string[]; fetched_at: Date };
        update: { posting_ids: string[]; fetched_at: Date };
      }) => {
        const now = new Date();
        const existing = this.findFetch(args.where.source_query_key_filter_key);
        if (existing) {
          Object.assign(existing, args.update, { updated_at: now });
          return { ...existing };
        }
        const row: ProviderQueryFetch = {
          id: `fetch-${++this.seq}`,
          created_at: now,
          updated_at: now,
          ...args.create,
        };
        this.fetches.push(row);
        return { ...row };
      },
    ),
    count: jest.fn(
      async (args: {
        where: {
          source: { in: string[] };
          query_key: { in: string[] };
          filter_key: { in: string[] };
          fetched_at: { gt: Date };
        };
      }) =>
        this.fetches.filter(
          (row) =>
            args.where.source.in.includes(row.source) &&
            args.where.query_key.in.includes(row.query_key) &&
            args.where.filter_key.in.includes(row.filter_key) &&
            row.fetched_at > args.where.fetched_at.gt,
        ).length,
    ),
  };

  readonly $transaction = jest.fn(<T>(writes: Promise<T>[]) =>
    Promise.all(writes),
  );

  posting(source: string, externalId: string): JobPosting | undefined {
    return this.findPosting({
      source_external_id: { source, external_id: externalId },
    });
  }

  /** Moves every log entry back in time, as if `ms` had passed. */
  ageQueryLog(ms: number): void {
    for (const row of this.fetches) {
      row.fetched_at = new Date(row.fetched_at.getTime() - ms);
    }
  }

  private findPosting(where: PostingKeyWhere): JobPosting | undefined {
    const { source, external_id } = where.source_external_id;
    return this.postings.find(
      (row) => row.source === source && row.external_id === external_id,
    );
  }

  private findFetch(key: FetchKey): ProviderQueryFetch | undefined {
    return this.fetches.find(
      (row) =>
        row.source === key.source &&
        row.query_key === key.query_key &&
        row.filter_key === key.filter_key,
    );
  }
}

/** Provider whose `search` and `getJob` are jest mocks around the given impls. */
class StubProvider implements JobProvider {
  readonly search: jest.Mock<
    Promise<JobListing[]>,
    [SearchQuery, ProviderCallOptions?]
  >;
  readonly getJob: jest.Mock<
    Promise<JobListing | null>,
    [string, ProviderCallOptions?]
  >;

  constructor(
    readonly source: string,
    impl: (query: SearchQuery) => Promise<JobListing[]>,
    getJobImpl: (id: string) => Promise<JobListing | null> = async () => null,
  ) {
    this.search = jest.fn(impl);
    this.getJob = jest.fn(getJobImpl);
  }
}

class ProviderA extends StubProvider {
  constructor(
    impl: (query: SearchQuery) => Promise<JobListing[]>,
    getJobImpl?: (id: string) => Promise<JobListing | null>,
  ) {
    super('provider-a', impl, getJobImpl);
  }
}

class ProviderB extends StubProvider {
  constructor(
    impl: (query: SearchQuery) => Promise<JobListing[]>,
    getJobImpl?: (id: string) => Promise<JobListing | null>,
  ) {
    super('provider-b', impl, getJobImpl);
  }
}

/**
 * A paging provider (default source provider-a): `pageImpl(query, page)`
 * answers each page, and `search` is its page 1.
 */
class PagedProvider extends StubProvider {
  paging = { pageSize: 2, maxPages: 5 };
  readonly searchPage: jest.Mock<
    Promise<ProviderPage>,
    [SearchQuery, ProviderPageOptions]
  >;

  constructor(
    pageImpl: (query: SearchQuery, page: number) => Promise<ProviderPage>,
    source = 'provider-a',
  ) {
    super(source, async (query) => (await pageImpl(query, 1)).listings);
    this.searchPage = jest.fn(
      (query: SearchQuery, options: ProviderPageOptions) =>
        pageImpl(query, options.page),
    );
  }
}

/**
 * Page `page` of `query`: two listings posted `ageDays` ago, with ids
 * `<query>-<page>-<n>` (of `source`, default provider-a).
 */
function pageOf(
  query: string,
  page: number,
  {
    hasMore = true,
    ageDays = 1,
    source = 'provider-a',
  }: { hasMore?: boolean; ageDays?: number; source?: string } = {},
): ProviderPage {
  return {
    hasMore,
    listings: [1, 2].map((n) =>
      listing({
        id: `${query}-${page}-${n}`,
        title: `Engineer ${source} ${query} ${page} ${n}`,
        url: `https://x.com/${source}/${query}/${page}/${n}`,
        postedDate: daysAgo(ageDays),
        source,
      }),
    ),
  };
}

/** Lets pending promise callbacks run. */
async function flush(rounds = 10): Promise<void> {
  for (let round = 0; round < rounds; round++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

interface Harness {
  service: JobSearchService;
  logger: ReturnType<typeof makeLogger>;
  db: FakePostingsDb;
  registry: ProviderRegistry;
}

/**
 * A search service over `db`. Two harnesses built over the same `db` are two
 * app instances (or one before and after a restart) sharing one database.
 */
function buildHarness(
  providers: JobProvider[] = [],
  db: FakePostingsDb = new FakePostingsDb(),
): Harness {
  const registry = new ProviderRegistry();
  providers.forEach((provider) => registry.register(provider));

  const logger = makeLogger();
  const service = new JobSearchService(
    registry,
    new DeduplicationService(),
    new JobPostingsService(
      db as never,
      logger as never,
      {
        toUsd: () => null,
      } as never,
    ),
    new ProviderQueryLogService(db as never),
    logger as never,
  );

  return { service, logger, db, registry };
}

describe('JobSearchService', () => {
  describe('fan-out', () => {
    it('runs 5 queries against 1 provider as 5 concurrent calls', async () => {
      // The barrier only releases once all 5 calls have started, so a
      // sequential implementation deadlocks instead of quietly passing.
      let started = 0;
      let release!: () => void;
      const barrier = new Promise<void>((resolve) => {
        release = resolve;
      });

      const provider = new ProviderA(async (query) => {
        started += 1;
        if (started === 5) {
          release();
        }
        await barrier;
        return [
          listing({
            id: `id-${query.query}`,
            url: `https://x.com/${query.query}`,
          }),
        ];
      });

      const { service } = buildHarness([provider]);

      const queries: SearchQuery[] = ['a', 'b', 'c', 'd', 'e'].map((q) => ({
        query: q,
      }));
      const result = await service.search(queries);

      expect(provider.search).toHaveBeenCalledTimes(5);
      expect(started).toBe(5);
      expect(result.total).toBe(5);
      expect(result.degraded).toBe(false);
    });

    it('runs the cross product of queries and providers', async () => {
      const providerA = new ProviderA(async (query) => [
        listing({
          id: `a-${query.query}`,
          url: `https://a.com/${query.query}`,
          source: 'provider-a',
        }),
      ]);
      const providerB = new ProviderB(async (query) => [
        listing({
          id: `b-${query.query}`,
          url: `https://b.com/${query.query}`,
          source: 'provider-b',
        }),
      ]);

      const { service } = buildHarness([providerA, providerB]);

      const result = await service.search([{ query: 'x' }, { query: 'y' }]);

      expect(providerA.search).toHaveBeenCalledTimes(2);
      expect(providerB.search).toHaveBeenCalledTimes(2);
      expect(result.total).toBe(4);
    });

    it('sends the trimmed query text and only the remote filter to the provider', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await service.search([
        {
          query: '  react developer ',
          filters: { remote: true, location: 'Berlin' },
          providerConfig: { pages: 2 },
        },
        { query: 'vue', filters: { remote: false, location: 'Paris' } },
      ]);

      expect(provider.search).toHaveBeenCalledWith(
        { query: 'react developer', filters: { remote: true } },
        CALL_OPTIONS,
      );
      expect(provider.search).toHaveBeenCalledWith(
        { query: 'vue' },
        CALL_OPTIONS,
      );
    });

    it('preserves provider registration order, then query order', async () => {
      const providerA = new ProviderA(async (query) => [
        listing({
          id: `a-${query.query}`,
          url: `https://a.com/${query.query}`,
        }),
      ]);
      const providerB = new ProviderB(async (query) => [
        listing({
          id: `b-${query.query}`,
          url: `https://b.com/${query.query}`,
        }),
      ]);

      const { service } = buildHarness([providerA, providerB]);

      const result = await service.search([{ query: '1' }, { query: '2' }], {
        limit: MAX_PAGE_SIZE,
      });

      expect(result.jobs.map((job) => job.id)).toEqual([
        'a-1',
        'a-2',
        'b-1',
        'b-2',
      ]);
    });
  });

  describe('degraded results', () => {
    it('returns the surviving provider results and logs a warning when one provider fails', async () => {
      const healthy = new ProviderA(async () => [
        listing({ id: 'ok-1', url: 'https://ok.com/1' }),
      ]);
      const broken = new ProviderB(async () => {
        throw new Error('upstream exploded');
      });

      const { service, logger } = buildHarness([healthy, broken]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.jobs.map((job) => job.id)).toEqual(['ok-1']);
      expect(result.total).toBe(1);
      expect(result.degraded).toBe(true);
      // Failures are reported by provider source id, not class name.
      expect(result.failures).toEqual([
        {
          provider: 'provider-b',
          query: 'react',
          reason: 'unavailable',
        },
      ]);
      // The upstream detail is logged, never returned.
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('provider-b'),
      );
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('upstream exploded'),
      );
    });

    it('treats a provider that never responds as a failure without stalling the search', async () => {
      const healthy = new ProviderA(async () => [
        listing({ id: 'ok-1', url: 'https://ok.com/1' }),
      ]);
      const hanging = new ProviderB(() => new Promise<JobListing[]>(() => {}));

      const { service } = buildHarness([healthy, hanging]);

      const result = await service.search([{ query: 'react' }], {
        providerTimeoutMs: 20,
      });

      expect(result.jobs.map((job) => job.id)).toEqual(['ok-1']);
      expect(result.degraded).toBe(true);
      expect(result.failures[0].provider).toBe('provider-b');
      expect(result.failures[0].reason).toBe('timeout');
    });

    it.each([
      ['rate_limited', 'rate_limited'],
      ['not_configured', 'not_configured'],
      ['timeout', 'timeout'],
      ['http', 'unavailable'],
      ['invalid_response', 'unavailable'],
    ] as const)(
      'reports a %s JobProviderError as the %s code without its message',
      async (kind, code) => {
        const failing = new ProviderA(async () => {
          throw new JobProviderError(
            'provider-a',
            kind,
            'secret upstream detail https://internal/api?key=abc',
          );
        });
        const { service, logger } = buildHarness([failing]);

        const result = await service.search([{ query: 'react' }]);

        expect(result.failures).toEqual([
          { provider: 'provider-a', query: 'react', reason: code },
        ]);
        expect(JSON.stringify(result)).not.toContain('secret upstream detail');
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('secret upstream detail'),
        );
      },
    );

    it('aborts the signal of a provider call that timed out', async () => {
      let signal: AbortSignal | undefined;
      const hanging = new ProviderA(() => new Promise<JobListing[]>(() => {}));
      hanging.search.mockImplementation(
        (_query: SearchQuery, options?: ProviderCallOptions) => {
          signal = options?.signal;
          return new Promise<JobListing[]>(() => {});
        },
      );
      const { service } = buildHarness([hanging]);

      await service.search([{ query: 'react' }], { providerTimeoutMs: 20 });

      expect(signal).toBeDefined();
      expect(signal?.aborted).toBe(true);
    });

    it('leaves the signal of a provider call that answered in time untouched', async () => {
      let signal: AbortSignal | undefined;
      const fast = new ProviderA(async () => []);
      fast.search.mockImplementation(
        async (_query: SearchQuery, options?: ProviderCallOptions) => {
          signal = options?.signal;
          return [];
        },
      );
      const { service } = buildHarness([fast]);

      await service.search([{ query: 'react' }]);

      expect(signal?.aborted).toBe(false);
    });

    it('reports a provider that returns a non-array result as a failure', async () => {
      const rogue = new ProviderA(
        async () => ({ data: [] }) as unknown as JobListing[],
      );
      const { service, logger } = buildHarness([rogue]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.jobs).toEqual([]);
      expect(result.degraded).toBe(true);
      expect(result.failures).toEqual([
        { provider: 'provider-a', query: 'react', reason: 'unavailable' },
      ]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('non-array'),
      );
    });

    it('skips null entries inside an otherwise valid provider result', async () => {
      const sloppy = new ProviderA(async () => [
        listing({ id: 'real', url: 'https://x.com/real' }),
        null as unknown as JobListing,
      ]);
      const { service } = buildHarness([sloppy]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.jobs.map((job) => job.id)).toEqual(['real']);
      expect(result.degraded).toBe(false);
    });

    it('is not degraded when every provider succeeds', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.degraded).toBe(false);
      expect(result.unavailable).toBe(false);
      expect(result.failures).toEqual([]);
    });

    it('is neither degraded nor unavailable when only not_configured providers failed beside an answer', async () => {
      const healthy = new ProviderA(async () => [
        listing({ id: 'ok-1', url: 'https://ok.com/1' }),
      ]);
      const unconfigured = new ProviderB(async () => {
        throw new JobProviderError('provider-b', 'not_configured', 'no key');
      });
      const { service } = buildHarness([healthy, unconfigured]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.jobs.map((job) => job.id)).toEqual(['ok-1']);
      expect(result.degraded).toBe(false);
      expect(result.unavailable).toBe(false);
      expect(result.failures).toEqual([
        { provider: 'provider-b', query: 'react', reason: 'not_configured' },
      ]);
    });

    it('is degraded, not unavailable, when a source answered with no job and another failed', async () => {
      const empty = new ProviderA(async () => []);
      const broken = new ProviderB(async () => {
        throw new JobProviderError('provider-b', 'rate_limited', '429');
      });
      const { service } = buildHarness([empty, broken]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.total).toBe(0);
      expect(result.degraded).toBe(true);
      expect(result.unavailable).toBe(false);
    });

    it.each([
      ['timeout', true],
      ['not_configured', false],
    ] as const)(
      'is unavailable when every source failed (%s), degraded: %s',
      async (kind, degraded) => {
        const first = new ProviderA(async () => {
          throw new JobProviderError('provider-a', kind, 'down');
        });
        const second = new ProviderB(async () => {
          throw new JobProviderError('provider-b', 'not_configured', 'no key');
        });
        const { service } = buildHarness([first, second]);

        const result = await service.search([{ query: 'react' }]);

        expect(result.jobs).toEqual([]);
        expect(result.unavailable).toBe(true);
        expect(result.degraded).toBe(degraded);
      },
    );
  });

  describe('incomplete answers', () => {
    const USER = 'auth0|incomplete-user';

    it('keeps the rows of an incomplete first page but logs nothing, on the public board', async () => {
      let incomplete = true;
      const provider = new PagedProvider(async (query, page) => ({
        ...pageOf(query.query, page, { hasMore: false }),
        ...(incomplete ? { incomplete: true } : {}),
      }));
      const { service, logger, db } = buildHarness([provider]);

      const first = await service.search([{ query: 'react' }]);
      incomplete = false;
      const second = await service.search([{ query: 'react' }]);
      const third = await service.search([{ query: 'react' }]);

      expect(first.jobs.map((job) => job.id)).toEqual([
        'react-1-1',
        'react-1-2',
      ]);
      expect(first).toMatchObject({
        failures: [],
        degraded: false,
        unavailable: false,
      });
      expect(logger.debug).toHaveBeenCalledWith(
        'provider-a "react": answer incomplete; keeping its 1 page(s), unlogged',
      );
      // Asked again after the incomplete answer, then logged and reused.
      expect(second.jobs).toHaveLength(2);
      expect(third.jobs).toHaveLength(2);
      expect(provider.searchPage).toHaveBeenCalledTimes(2);
      expect(db.fetches).toHaveLength(1);
    });

    it("keeps the rows of an incomplete first page but logs nothing, in a user's run", async () => {
      const provider = new PagedProvider(async (query, page) => ({
        ...pageOf(query.query, page, { hasMore: false }),
        incomplete: true,
      }));
      const { service, db } = buildHarness([provider]);

      const result = await service.fetchPostings([{ query: 'react' }], {
        budgetUserId: USER,
      });

      expect(result.postings).toHaveLength(2);
      expect(result).toMatchObject({ failures: [], succeededTasks: 1 });
      expect(db.fetches).toEqual([]);
    });

    it('keeps every page read when a later page is incomplete, logging nothing', async () => {
      const provider = new PagedProvider(async (query, page) =>
        page === 2
          ? {
              ...pageOf(query.query, page, { hasMore: false }),
              incomplete: true,
            }
          : pageOf(query.query, page),
      );
      const { service, logger, db } = buildHarness([provider]);

      const result = await service.fetchPostings([{ query: 'react' }], {
        budgetUserId: USER,
      });

      expect(result.postings.map((row) => row.external_id)).toEqual([
        'react-1-1',
        'react-1-2',
        'react-2-1',
        'react-2-2',
      ]);
      expect(result.providerCalls).toBe(2);
      expect(db.fetches).toEqual([]);
      expect(logger.debug).toHaveBeenCalledWith(
        'provider-a "react": answer incomplete; keeping its 2 page(s), unlogged',
      );
    });
  });

  describe('used-up allowance', () => {
    const USER = 'auth0|allowance-user';

    /** A provider whose every call finds its allowance used up. */
    function spent(source: string): StubProvider {
      return new StubProvider(source, async () => {
        throw new JobProviderError(
          source,
          'quota_exhausted',
          `${source} allowance used up: run out of searches`,
        );
      });
    }

    it('skips the task quietly: no failure, not degraded, not logged', async () => {
      const healthy = new ProviderA(async () => [
        listing({ id: 'ok-1', url: 'https://ok.com/1' }),
      ]);
      const { service, logger, db } = buildHarness([
        healthy,
        spent('provider-b'),
      ]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.jobs.map((job) => job.id)).toEqual(['ok-1']);
      expect(result.failures).toEqual([]);
      expect(result.degraded).toBe(false);
      expect(result.unavailable).toBe(false);
      expect(db.fetches.map((row) => row.source)).toEqual(['provider-a']);
      expect(logger.debug).toHaveBeenCalledWith(
        'provider-b skipped "react": allowance used up',
      );
      expect(logger.warn).not.toHaveBeenCalledWith(
        expect.stringContaining('provider-b'),
      );
    });

    it('is not unavailable, and not a success, when it is the only task', async () => {
      const { service } = buildHarness([spent('provider-a')]);

      const board = await service.search([{ query: 'react' }]);
      const fetched = await service.fetchPostings([{ query: 'react' }]);

      expect(board).toMatchObject({
        jobs: [],
        failures: [],
        degraded: false,
        unavailable: false,
      });
      expect(fetched).toMatchObject({
        postings: [],
        failures: [],
        succeededTasks: 0,
      });
    });

    it('fetches the task on the next search, as nothing was logged for it', async () => {
      let usedUp = true;
      const provider = new ProviderA(async () => {
        if (usedUp) {
          throw new JobProviderError(
            'provider-a',
            'quota_exhausted',
            'used up',
          );
        }
        return [listing({ id: 'a-1' })];
      });
      const { service } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'react' }]);
      usedUp = false;
      const result = await service.fetchPostings([{ query: 'react' }]);

      expect(provider.search).toHaveBeenCalledTimes(2);
      expect(result.postings.map((row) => row.external_id)).toEqual(['a-1']);
    });

    it('keeps the pages read before a later page found it used up, leaving the task unlogged', async () => {
      const provider = new PagedProvider(async (query, page) => {
        if (page === 2) {
          throw new JobProviderError(
            'provider-a',
            'quota_exhausted',
            'used up',
          );
        }
        return pageOf(query.query, page);
      });
      const { service, logger, db } = buildHarness([provider]);

      const result = await service.fetchPostings([{ query: 'react' }], {
        budgetUserId: USER,
      });

      expect(result.postings).toHaveLength(2);
      expect(result.failures).toEqual([]);
      expect(result.succeededTasks).toBe(1);
      expect(result.providerCalls).toBe(2);
      expect(db.fetches).toEqual([]);
      expect(logger.debug).toHaveBeenCalledWith(
        'provider-a skipped "react" page 2: allowance used up; keeping the 1 fetched, unlogged',
      );
      expect(logger.warn).not.toHaveBeenCalledWith(
        expect.stringContaining('page 2'),
      );
    });

    it('gives back the reservation of a later page the closed allowance did not send', async () => {
      const provider = new PagedProvider(async (query, page) => {
        if (page === 2) {
          throw new JobProviderError(
            'provider-a',
            'quota_exhausted',
            'not sent',
            {
              notSent: true,
            },
          );
        }
        return pageOf(query.query, page);
      });
      const { service } = buildHarness([provider]);

      const result = await service.fetchPostings([{ query: 'react' }], {
        budgetUserId: USER,
      });

      expect(result.providerCalls).toBe(1);
      expect(() =>
        service.reserveProviderCalls(USER, {
          'provider-a': PROVIDER_BUDGET_MAX_CALLS,
        }),
      ).not.toThrow();
    });

    it('makes no call and reports no failure for a provider whose canSearch is false (a paused allowance)', async () => {
      const paused = Object.assign(
        new ProviderB(async () => [
          listing({ id: 'b-1', source: 'provider-b', url: 'https://b.com/1' }),
        ]),
        { canSearch: () => false },
      );
      const healthy = new ProviderA(async () => [listing({ id: 'a-1' })]);
      const { service, db } = buildHarness([healthy, paused]);

      const board = await service.search([{ query: 'react' }]);
      const fetched = await service.fetchPostings([{ query: 'vue' }]);
      const misses = await service.countProviderMissesBySource(['go'], null);

      expect(paused.search).not.toHaveBeenCalled();
      expect(board).toMatchObject({ failures: [], degraded: false });
      expect(fetched).toMatchObject({
        failures: [],
        providerCalls: 1,
        succeededTasks: 1,
      });
      expect(misses).toEqual({ 'provider-a': 1, 'provider-b': 0 });
      expect(db.fetches.map((row) => row.source)).toEqual([
        'provider-a',
        'provider-a',
      ]);
    });
  });

  describe('deduplication', () => {
    it('merges the same job returned by two providers into one listing', async () => {
      const shared = 'https://boards.example.com/jobs/42';
      const providerA = new ProviderA(async () => [
        listing({ id: 'shared', url: shared, source: 'provider-a' }),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'shared', url: shared, source: 'provider-b' }),
      ]);

      const { service } = buildHarness([providerA, providerB]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.total).toBe(1);
      expect(result.jobs[0].source).toBe('provider-a');
      expect(result.jobs[0].sourceTags).toEqual(['provider-a', 'provider-b']);
    });

    it('deduplicates the same job returned by several queries of one provider', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'dup', url: 'https://example.com/jobs/dup' }),
      ]);
      const { service, db } = buildHarness([provider]);

      const result = await service.search([
        { query: 'react' },
        { query: 'frontend' },
        { query: 'javascript' },
      ]);

      expect(provider.search).toHaveBeenCalledTimes(3);
      expect(result.total).toBe(1);
      expect(db.postings).toHaveLength(1);
    });

    it("keeps the first registered provider's copy, at the rank of the earliest copy in the round robin", async () => {
      const shared = 'https://boards.example.com/jobs/42';
      const employer = new ProviderA(async () => [
        listing({ id: 'a-1', url: 'https://a.com/1', title: 'Engineer 1' }),
        listing({ id: 'a-2', url: 'https://a.com/2', title: 'Engineer 2' }),
        listing({
          id: 'a-42',
          url: shared,
          title: 'Staff Engineer',
          description: "The employer's own text",
        }),
      ]);
      const aggregator = new ProviderB(async () => [
        listing({
          id: 'b-42',
          url: shared,
          title: 'Staff Engineer',
          description: 'An excerpt',
          source: 'provider-b',
        }),
        listing({
          id: 'b-1',
          url: 'https://b.com/1',
          title: 'Engineer 3',
          source: 'provider-b',
        }),
      ]);
      const { service, db } = buildHarness([employer, aggregator]);

      const { postings, copies } = await service.fetchPostings([
        { query: 'react' },
      ]);
      const board = await service.search([{ query: 'react' }]);

      // The round robin is a-1, b-42, a-2, b-1, a-42: the aggregator's copy
      // ranks second, so the employer's survives there.
      expect(postings.map((row) => row.external_id)).toEqual([
        'a-1',
        'a-42',
        'a-2',
        'b-1',
      ]);
      expect(copies).toEqual({
        [db.posting('provider-a', 'a-42')!.id]: [
          db.posting('provider-b', 'b-42')!.id,
        ],
      });
      expect(board.jobs[1]).toMatchObject({
        id: 'a-42',
        source: 'provider-a',
        description: "The employer's own text",
        sourceTags: ['provider-a', 'provider-b'],
      });
    });

    it('lets a copy that states its reach replace one of unknown reach, at the earliest rank', async () => {
      const remote = {
        isRemote: true,
        company: 'Acme',
        title: 'Data Engineer',
      };
      const unknownReach = new ProviderA(async () => [
        listing({ id: 'a-1', url: 'https://a.com/1', title: 'Engineer 1' }),
        listing({ id: 'a-9', url: 'https://a.com/9', ...remote }),
      ]);
      const statedReach = new ProviderB(async () => [
        listing({
          id: 'b-9',
          url: 'https://b.com/9',
          source: 'provider-b',
          remoteScope: 'worldwide',
          ...remote,
        }),
      ]);
      const { service } = buildHarness([unknownReach, statedReach]);

      const result = await service.search([{ query: 'react' }]);

      // Round robin a-1, b-9, a-9: one job, shown second, with the reach.
      expect(result.jobs.map((job) => job.id)).toEqual(['a-1', 'b-9']);
      expect(result.jobs[1]).toMatchObject({
        remoteScope: 'worldwide',
        sourceTags: ['provider-a', 'provider-b'],
      });
    });

    it('maps the merged listings back to the surviving posting rows', async () => {
      const shared = 'https://boards.example.com/jobs/42';
      const providerA = new ProviderA(async () => [
        listing({ id: 'a-42', url: shared, source: 'provider-a' }),
        listing({ id: 'a-7', url: 'https://a.com/7', source: 'provider-a' }),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'b-42', url: shared, source: 'provider-b' }),
      ]);
      const { service, db } = buildHarness([providerA, providerB]);

      const { postings } = await service.fetchPostings([{ query: 'react' }]);

      // Both providers' postings are stored, but only the survivor is returned.
      expect(db.postings).toHaveLength(3);
      expect(postings.map((row) => row.id)).toEqual([
        db.posting('provider-a', 'a-42')!.id,
        db.posting('provider-a', 'a-7')!.id,
      ]);
    });
  });

  describe('post-search filters', () => {
    async function searchWith(
      listings: JobListing[],
      options?: JobSearchOptions,
    ) {
      const provider = new ProviderA(async () => listings);
      const { service, logger } = buildHarness([provider]);
      const result = await service.search([{ query: 'q' }], {
        limit: MAX_PAGE_SIZE,
        ...options,
      });
      return { result, logger };
    }

    it('keeps only remote listings when remote is true', async () => {
      const { result } = await searchWith(
        [
          listing({ id: 'r1', url: 'https://x.com/1', location: 'Remote, US' }),
          listing({
            id: 'o1',
            url: 'https://x.com/2',
            location: 'Berlin, Germany',
          }),
          listing({
            id: 'r2',
            url: 'https://x.com/3',
            location: 'Anywhere',
          }),
        ],
        { filters: { remote: true } },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['r1', 'r2']);
    });

    it('detects remote from the job title as well as the location', async () => {
      const { result } = await searchWith(
        [
          listing({
            id: 'r1',
            url: 'https://x.com/1',
            title: 'Backend Engineer (Remote)',
            location: 'Lisbon, Portugal',
          }),
        ],
        { filters: { remote: true } },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['r1']);
    });

    it.each([
      ['Senior Distributed Systems Engineer', 'distributed'],
      ['Remote Sensing Engineer', 'remote sensing'],
    ])('does not read "%s" as a remote position', async (title: string) => {
      const onSite = [
        listing({
          id: 'o1',
          url: 'https://x.com/1',
          title,
          location: 'Austin, TX',
        }),
      ];

      const remoteOnly = await searchWith(onSite, {
        filters: { remote: true },
      });
      expect(remoteOnly.result.jobs).toEqual([]);

      // ...and the same listing must survive the inverse filter, which is
      // where a false positive silently deletes an on-site job.
      const onSiteOnly = await searchWith(onSite, {
        filters: { remote: false },
      });
      expect(onSiteOnly.result.jobs.map((job) => job.id)).toEqual(['o1']);
    });

    it.each([
      'Backend Engineer - Remote Role',
      'Designer (Remote)',
      'Fully Remote Data Analyst',
      'Support Rep - work from home',
    ])('reads "%s" as a remote position', async (title: string) => {
      const { result } = await searchWith(
        [
          listing({
            id: 'r1',
            url: 'https://x.com/1',
            title,
            location: 'Austin, TX',
          }),
        ],
        { filters: { remote: true } },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['r1']);
    });

    it('still reads the looser remote vocabulary in the location', async () => {
      const { result } = await searchWith(
        [
          listing({
            id: 'r1',
            url: 'https://x.com/1',
            title: 'Platform Engineer',
            location: 'Distributed team',
          }),
        ],
        { filters: { remote: true } },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['r1']);
    });

    it('keeps only non-remote listings when remote is false', async () => {
      const { result } = await searchWith(
        [
          listing({ id: 'r1', url: 'https://x.com/1', location: 'Remote' }),
          listing({ id: 'o1', url: 'https://x.com/2', location: 'Berlin' }),
        ],
        { filters: { remote: false } },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['o1']);
    });

    it('applies no remote filter when remote is undefined', async () => {
      const { result } = await searchWith(
        [
          listing({ id: 'r1', url: 'https://x.com/1', location: 'Remote' }),
          listing({ id: 'o1', url: 'https://x.com/2', location: 'Berlin' }),
        ],
        { filters: {} },
      );

      expect(result.jobs).toHaveLength(2);
    });

    it('filters by source, case-insensitively and across merged source tags', async () => {
      const shared = 'https://boards.example.com/jobs/42';
      const providerA = new ProviderA(async () => [
        listing({ id: 'merged', url: shared, source: 'provider-a' }),
        listing({ id: 'a-only', url: 'https://a.com/1', source: 'provider-a' }),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'b-42', url: shared, source: 'provider-b' }),
        listing({ id: 'b-only', url: 'https://b.com/1', source: 'provider-b' }),
      ]);
      const { service } = buildHarness([providerA, providerB]);

      const result = await service.search([{ query: 'q' }], {
        filters: { sources: ['PROVIDER-B'] },
      });

      expect(result.jobs.map((job) => job.id)).toEqual(['merged', 'b-only']);
    });

    it('keeps listings whose salary range overlaps the requested range', async () => {
      const { result } = await searchWith(
        [
          listing({
            id: 'below',
            url: 'https://x.com/1',
            salaryMin: 40_000,
            salaryMax: 60_000,
          }),
          listing({
            id: 'overlap',
            url: 'https://x.com/2',
            salaryMin: 90_000,
            salaryMax: 120_000,
          }),
          listing({
            id: 'above',
            url: 'https://x.com/3',
            salaryMin: 300_000,
            salaryMax: 400_000,
          }),
        ],
        { filters: { salaryMin: 100_000, salaryMax: 200_000 } },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['overlap']);
    });

    it('treats a one-sided salary range as a point value', async () => {
      const { result } = await searchWith(
        [
          listing({
            id: 'min-only',
            url: 'https://x.com/1',
            salaryMin: 150_000,
          }),
          listing({
            id: 'max-only',
            url: 'https://x.com/2',
            salaryMax: 80_000,
          }),
        ],
        { filters: { salaryMin: 100_000 } },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['min-only']);
    });

    it('excludes listings with no salary data while a salary filter is active', async () => {
      const { result } = await searchWith(
        [
          listing({ id: 'unknown', url: 'https://x.com/1' }),
          listing({ id: 'known', url: 'https://x.com/2', salaryMin: 120_000 }),
        ],
        { filters: { salaryMin: 100_000 } },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['known']);
    });

    it('keeps listings with no salary data when no salary filter is active', async () => {
      const { result } = await searchWith(
        [listing({ id: 'unknown', url: 'https://x.com/1' })],
        { filters: { remote: false } },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['unknown']);
    });

    it('combines filters conjunctively', async () => {
      const { result } = await searchWith(
        [
          listing({
            id: 'match',
            url: 'https://x.com/1',
            location: 'Remote',
            source: 'jsearch',
            salaryMin: 130_000,
          }),
          listing({
            id: 'wrong-source',
            url: 'https://x.com/2',
            location: 'Remote',
            source: 'other',
            salaryMin: 130_000,
          }),
          listing({
            id: 'not-remote',
            url: 'https://x.com/3',
            location: 'Berlin',
            source: 'jsearch',
            salaryMin: 130_000,
          }),
          listing({
            id: 'underpaid',
            url: 'https://x.com/4',
            location: 'Remote',
            source: 'jsearch',
            salaryMin: 40_000,
            salaryMax: 50_000,
          }),
        ],
        {
          filters: { remote: true, sources: ['jsearch'], salaryMin: 100_000 },
        },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['match']);
    });
  });

  describe('applyFilters', () => {
    it('re-filters listings without touching providers', () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      const filtered = service.applyFilters(
        [
          listing({ id: 'remote', isRemote: true }),
          listing({ id: 'onsite', isRemote: false }),
        ],
        { remote: true },
      );

      expect(filtered.map((job) => job.id)).toEqual(['remote']);
      expect(provider.search).not.toHaveBeenCalled();
    });

    it('returns the input untouched when no filters are given', () => {
      const { service } = buildHarness([]);
      const input = [listing({ id: 'a' })];

      expect(service.applyFilters(input)).toBe(input);
    });
  });

  describe('pagination', () => {
    function manyListings(count: number): JobListing[] {
      return Array.from({ length: count }, (_unused, index) =>
        listing({
          id: `job-${index}`,
          url: `https://example.com/jobs/${index}`,
        }),
      );
    }

    async function paginate(count: number, options?: JobSearchOptions) {
      const provider = new ProviderA(async () => manyListings(count));
      const { service } = buildHarness([provider]);
      return service.search([{ query: 'q' }], options);
    }

    it('returns the first page by default', async () => {
      const result = await paginate(30);

      expect(result.offset).toBe(0);
      expect(result.limit).toBe(DEFAULT_PAGE_SIZE);
      expect(result.jobs).toHaveLength(DEFAULT_PAGE_SIZE);
      expect(result.jobs[0].id).toBe('job-0');
      expect(result.total).toBe(30);
      expect(result.hasMore).toBe(true);
    });

    it('honours offset and limit', async () => {
      const result = await paginate(30, { offset: 10, limit: 5 });

      expect(result.jobs.map((job) => job.id)).toEqual([
        'job-10',
        'job-11',
        'job-12',
        'job-13',
        'job-14',
      ]);
      expect(result.total).toBe(30);
      expect(result.hasMore).toBe(true);
    });

    it('reports hasMore false on the last page', async () => {
      const result = await paginate(12, { offset: 10, limit: 5 });

      expect(result.jobs).toHaveLength(2);
      expect(result.hasMore).toBe(false);
    });

    it('returns an empty page past the end without changing total', async () => {
      const result = await paginate(5, { offset: 100, limit: 10 });

      expect(result.jobs).toEqual([]);
      expect(result.total).toBe(5);
      expect(result.hasMore).toBe(false);
    });

    it('clamps limit to the maximum page size', async () => {
      const result = await paginate(MAX_PAGE_SIZE + 10, { limit: 500 });

      expect(result.limit).toBe(MAX_PAGE_SIZE);
      expect(result.jobs).toHaveLength(MAX_PAGE_SIZE);
    });

    it('clamps negative and fractional pagination inputs', async () => {
      const result = await paginate(10, { offset: -5, limit: 2.7 });

      expect(result.offset).toBe(0);
      expect(result.limit).toBe(2);
    });

    it('falls back to defaults for non-finite pagination inputs', async () => {
      const result = await paginate(10, { offset: NaN, limit: Infinity });

      expect(result.offset).toBe(0);
      expect(result.limit).toBe(DEFAULT_PAGE_SIZE);
    });

    it('counts total after filtering, not before', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'r1', url: 'https://x.com/1', location: 'Remote' }),
        listing({ id: 'o1', url: 'https://x.com/2', location: 'Berlin' }),
        listing({ id: 'o2', url: 'https://x.com/3', location: 'Paris' }),
      ]);
      const { service } = buildHarness([provider]);

      const result = await service.search([{ query: 'q' }], {
        filters: { remote: true },
      });

      expect(result.total).toBe(1);
    });
  });

  describe('input guards', () => {
    it('returns an empty response and calls no provider when every query is blank', async () => {
      const provider = new ProviderA(async () => [listing()]);
      const { service, logger, db } = buildHarness([provider]);

      const result = await service.search([{ query: '' }, { query: '   ' }]);

      expect(provider.search).not.toHaveBeenCalled();
      expect(db.providerQueryFetch.findUnique).not.toHaveBeenCalled();
      expect(result).toEqual({
        jobs: [],
        total: 0,
        offset: 0,
        limit: DEFAULT_PAGE_SIZE,
        hasMore: false,
        degraded: false,
        unavailable: false,
        failures: [],
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('no usable queries'),
      );
    });

    it('ignores blank queries alongside valid ones', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await service.search([{ query: 'react' }, { query: '  ' }]);

      expect(provider.search).toHaveBeenCalledTimes(1);
      expect(provider.search).toHaveBeenCalledWith(
        { query: 'react' },
        CALL_OPTIONS,
      );
    });

    it('reports an unavailable result when no providers are registered', async () => {
      const { service, logger } = buildHarness([]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.total).toBe(0);
      // A misconfigured app must not look like "nothing matched your search",
      // but a configuration fault is not a partial-results warning either.
      expect(result.unavailable).toBe(true);
      expect(result.degraded).toBe(false);
      expect(result.failures).toEqual([
        {
          provider: 'none',
          query: '',
          reason: 'not_configured',
        },
      ]);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('no registered providers'),
      );
    });

    it('collapses queries with the same text up to case and whitespace into a single provider call', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await service.search([
        { query: 'react developer' },
        { query: 'react developer' },
        { query: '  React   Developer ' },
      ]);

      expect(provider.search).toHaveBeenCalledTimes(1);
    });

    it('keeps queries apart only when their remote filter differs', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await service.search([
        { query: 'react' },
        { query: 'react', filters: { remote: true } },
        { query: 'react', providerConfig: { page: 2 } },
        { query: 'react', filters: { remote: false, location: 'Berlin' } },
      ]);

      expect(provider.search).toHaveBeenCalledTimes(2);
    });

    it('handles an empty query array', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      const result = await service.search([]);

      expect(provider.search).not.toHaveBeenCalled();
      expect(result.total).toBe(0);
    });
  });

  describe('provider remote flag', () => {
    it('prefers the provider isRemote flag over location and title text', async () => {
      const provider = new ProviderA(async () => [
        listing({
          id: 'flag-remote',
          url: 'https://x.com/1',
          location: 'Berlin, Germany',
          isRemote: true,
        }),
        listing({
          id: 'flag-onsite',
          url: 'https://x.com/2',
          title: 'Designer (Remote)',
          location: 'Remote',
          isRemote: false,
        }),
        listing({
          id: 'text-remote',
          url: 'https://x.com/3',
          location: 'Remote',
        }),
      ]);
      const { service, db } = buildHarness([provider]);

      const remote = await service.search([{ query: 'q' }], {
        filters: { remote: true },
      });
      const onSite = await service.search([{ query: 'q' }], {
        filters: { remote: false },
      });

      expect(remote.jobs.map((job) => job.id)).toEqual([
        'flag-remote',
        'text-remote',
      ]);
      expect(onSite.jobs.map((job) => job.id)).toEqual(['flag-onsite']);
      // The flag or inference is stored, so every later read agrees.
      expect(db.posting('provider-a', 'text-remote')?.is_remote).toBe(true);
    });
  });

  describe('query log', () => {
    it('serves a repeated (provider, query) from the log without calling the provider', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'a', url: 'https://x.com/a' }),
      ]);
      const { service } = buildHarness([provider]);

      const first = await service.search([{ query: 'React' }]);
      const second = await service.search([{ query: ' react ' }], {
        offset: 0,
        limit: 5,
      });

      expect(provider.search).toHaveBeenCalledTimes(1);
      expect(second.jobs.map((job) => job.id)).toEqual(['a']);
      expect(second.total).toBe(first.total);
    });

    it('is shared by every instance over the same database (restart safety)', async () => {
      const db = new FakePostingsDb();
      const providerBefore = new ProviderA(async () => [
        listing({ id: 'a', url: 'https://x.com/a' }),
        listing({ id: 'b', url: 'https://x.com/b' }),
      ]);
      const providerAfter = new ProviderA(async () => []);
      const before = buildHarness([providerBefore], db);
      const after = buildHarness([providerAfter], db);

      const first = await before.service.fetchPostings([{ query: 'react' }]);
      const second = await after.service.fetchPostings([{ query: 'react' }]);

      expect(first.providerCalls).toBe(1);
      expect(second.providerCalls).toBe(0);
      expect(providerAfter.search).not.toHaveBeenCalled();
      expect(second.postings.map((row) => row.id)).toEqual(
        first.postings.map((row) => row.id),
      );
    });

    it('only calls the provider for queries that are not logged yet', async () => {
      const provider = new ProviderA(async (query) => [
        listing({ id: query.query, url: `https://x.com/${query.query}` }),
      ]);
      const { service } = buildHarness([provider]);

      await service.search([{ query: 'react' }]);
      const result = await service.fetchPostings([
        { query: 'react' },
        { query: 'vue' },
      ]);

      expect(provider.search).toHaveBeenCalledTimes(2);
      expect(provider.search).toHaveBeenLastCalledWith(
        { query: 'vue' },
        CALL_OPTIONS,
      );
      expect(result.providerCalls).toBe(1);
      expect(result.postings.map((row) => row.external_id)).toEqual([
        'react',
        'vue',
      ]);
    });

    it('calls the provider again once the entry is older than the TTL', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'a', url: 'https://x.com/a' }),
      ]);
      const { service, db } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'react' }]);
      db.ageQueryLog(QUERY_LOG_TTL_MS + 1000);
      const result = await service.fetchPostings([{ query: 'react' }]);

      expect(provider.search).toHaveBeenCalledTimes(2);
      expect(result.providerCalls).toBe(1);
    });

    it('bypasses and then rewrites the log when refresh is set', async () => {
      let call = 0;
      const provider = new ProviderA(async () => {
        call += 1;
        return [listing({ id: `v${call}`, url: `https://x.com/v${call}` })];
      });
      const { service } = buildHarness([provider]);

      await service.search([{ query: 'react' }]);
      const refreshed = await service.search([{ query: 'react' }], {
        refresh: true,
      });
      const afterRefresh = await service.search([{ query: 'react' }]);

      expect(provider.search).toHaveBeenCalledTimes(2);
      expect(refreshed.jobs.map((job) => job.id)).toEqual(['v2']);
      expect(afterRefresh.jobs.map((job) => job.id)).toEqual(['v2']);
    });

    it('counts every task as a provider call on refresh', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'react' }, { query: 'vue' }]);
      const refreshed = await service.fetchPostings(
        [{ query: 'react' }, { query: 'vue' }],
        { refresh: true },
      );

      expect(refreshed.providerCalls).toBe(2);
      expect(provider.search).toHaveBeenCalledTimes(4);
    });

    it("keeps a metered provider's fresh entries on refresh", async () => {
      const free = new ProviderA(async () => []);
      const metered = Object.assign(new ProviderB(async () => []), {
        metered: true,
      });
      const { service } = buildHarness([free, metered]);

      await service.fetchPostings([{ query: 'react' }]);
      const refreshed = await service.fetchPostings([{ query: 'react' }], {
        refresh: true,
      });

      expect(free.search).toHaveBeenCalledTimes(2);
      expect(metered.search).toHaveBeenCalledTimes(1);
      expect(refreshed.providerCalls).toBe(1);
    });

    it('keys entries by the remote filter', async () => {
      const provider = new ProviderA(async () => []);
      const { service, db } = buildHarness([provider]);

      await service.search([{ query: 'react' }]);
      await service.search([{ query: 'react', filters: { remote: true } }]);
      await service.search([{ query: 'react', filters: { remote: false } }]);

      expect(provider.search).toHaveBeenCalledTimes(2);
      expect(
        db.fetches.map((row) => [row.source, row.query_key, row.filter_key]),
      ).toEqual([
        ['provider-a', 'react', ''],
        ['provider-a', 'react', 'remote=true'],
      ]);
    });

    it('keys and sends only the filters a provider supports', async () => {
      const countryOnly = Object.assign(new ProviderA(async () => []), {
        supportedSearchFilters: ['country'] as const,
      });
      const remoteOnly = Object.assign(new ProviderB(async () => []), {
        supportedSearchFilters: ['remote'] as const,
      });
      const { service, db } = buildHarness([countryOnly, remoteOnly]);

      const result = await service.fetchPostings(
        searchesPerLocation(['react'], { remote: true }, ['AR', 'BR']),
      );

      expect(countryOnly.search.mock.calls.map(([search]) => search)).toEqual([
        { query: 'react', filters: { country: 'AR' } },
        { query: 'react', filters: { country: 'BR' } },
      ]);
      // The Locations collapse into one search for a provider without them.
      expect(remoteOnly.search.mock.calls.map(([search]) => search)).toEqual([
        { query: 'react', filters: { remote: true } },
      ]);
      expect(result.providerCalls).toBe(3);
      expect(db.fetches.map((row) => [row.source, row.filter_key])).toEqual([
        ['provider-a', 'country=AR'],
        ['provider-a', 'country=BR'],
        ['provider-b', 'remote=true'],
      ]);
      await expect(
        service.countProviderMisses(['react'], { remote: true }, false, [
          'AR',
          'BR',
        ]),
      ).resolves.toBe(0);
      await expect(
        service.countProviderMisses(['react', 'vue'], { remote: true }, false, [
          'AR',
          'BR',
        ]),
      ).resolves.toBe(3);
    });

    it('keys entries by the country, combined with the remote filter', async () => {
      const provider = new ProviderA(async () => []);
      const { service, db } = buildHarness([provider]);

      await service.fetchPostings(
        searchesPerLocation(['react'], { remote: true }, ['AR', 'BR']),
      );
      await service.fetchPostings(
        searchesPerLocation(['React '], { remote: true }, ['AR']),
      );
      await service.fetchPostings(searchesPerLocation(['react'], null, ['AR']));

      expect(provider.search).toHaveBeenCalledTimes(3);
      expect(provider.search).toHaveBeenCalledWith(
        { query: 'react', filters: { remote: true, country: 'AR' } },
        CALL_OPTIONS,
      );
      expect(provider.search).toHaveBeenCalledWith(
        { query: 'react', filters: { country: 'AR' } },
        CALL_OPTIONS,
      );
      expect(db.fetches.map((row) => row.filter_key)).toEqual([
        'country=AR&remote=true',
        'country=BR&remote=true',
        'country=AR',
      ]);
    });

    it('measures freshness with the provider queryLogTtlMs when it has one', async () => {
      const slow = Object.assign(new ProviderA(async () => []), {
        queryLogTtlMs: 6 * 60 * 60 * 1000,
      });
      const quick = new ProviderB(async () => []);
      const { service, db } = buildHarness([slow, quick]);

      await service.fetchPostings([{ query: 'react' }]);
      db.ageQueryLog(QUERY_LOG_TTL_MS + 1000);
      const result = await service.fetchPostings([{ query: 'react' }]);

      expect(slow.search).toHaveBeenCalledTimes(1);
      expect(quick.search).toHaveBeenCalledTimes(2);
      expect(result.providerCalls).toBe(1);
    });

    it('logs the posting ids in provider order', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'z', url: 'https://x.com/z' }),
        listing({ id: 'a', url: 'https://x.com/a' }),
      ]);
      const { service, db } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'React  Dev' }]);

      expect(db.fetches).toHaveLength(1);
      expect(db.fetches[0]).toMatchObject({
        source: 'provider-a',
        query_key: 'react dev',
        filter_key: '',
        posting_ids: [
          db.posting('provider-a', 'z')!.id,
          db.posting('provider-a', 'a')!.id,
        ],
      });
    });

    it('does not log a failed provider call', async () => {
      const provider = new ProviderA(async () => []);
      provider.search
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce([
          listing({ id: 'ok', url: 'https://x.com/ok' }),
        ]);
      const { service, db } = buildHarness([provider]);

      const failed = await service.search([{ query: 'react' }]);
      expect(db.fetches).toHaveLength(0);
      const retried = await service.search([{ query: 'react' }]);

      expect(failed.degraded).toBe(true);
      expect(retried.degraded).toBe(false);
      expect(retried.jobs.map((job) => job.id)).toEqual(['ok']);
      expect(provider.search).toHaveBeenCalledTimes(2);
    });

    it('does not log a non-array provider result', async () => {
      const provider = new ProviderA(
        async () => ({ data: [] }) as unknown as JobListing[],
      );
      const { service, db } = buildHarness([provider]);

      await service.search([{ query: 'react' }]);
      await service.search([{ query: 'react' }]);

      expect(provider.search).toHaveBeenCalledTimes(2);
      expect(db.fetches).toHaveLength(0);
    });

    it('reports a provider timeout as a failure, counts the call and logs nothing', async () => {
      const hanging = new ProviderA(() => new Promise<JobListing[]>(() => {}));
      const { service, db } = buildHarness([hanging]);

      const result = await service.fetchPostings([{ query: 'react' }], {
        providerTimeoutMs: 10,
      });

      expect(result).toEqual({
        postings: [],
        copies: {},
        providerCalls: 1,
        failures: [
          { provider: 'provider-a', query: 'react', reason: 'timeout' },
        ],
        succeededTasks: 0,
      });
      expect(db.fetches).toHaveLength(0);
    });

    it('still returns the stored postings when the log write fails', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'a', url: 'https://x.com/a' }),
      ]);
      const { service, db, logger } = buildHarness([provider]);
      db.providerQueryFetch.upsert.mockRejectedValueOnce(
        new Error('db hiccup'),
      );

      const result = await service.fetchPostings([{ query: 'react' }]);

      expect(result.failures).toEqual([]);
      expect(result.postings.map((row) => row.external_id)).toEqual(['a']);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('db hiccup'),
      );
    });

    it('bumps last_seen_at only when a provider returns the posting', async () => {
      const providerA = new ProviderA(async () => [
        listing({ id: 'a', url: 'https://x.com/a' }),
      ]);
      const { service, db } = buildHarness([providerA]);

      await service.fetchPostings([{ query: 'react' }]);
      const stored = db.posting('provider-a', 'a')!;
      const firstSeen = new Date('2025-12-01T00:00:00Z');
      const seenEarlier = new Date('2026-01-01T00:00:00Z');
      stored.first_seen_at = firstSeen;
      stored.last_seen_at = seenEarlier;

      await service.fetchPostings([{ query: 'react' }]);
      expect(db.posting('provider-a', 'a')!.last_seen_at).toBe(seenEarlier);

      await service.fetchPostings([{ query: 'react' }], { refresh: true });
      expect(
        db.posting('provider-a', 'a')!.last_seen_at.getTime(),
      ).toBeGreaterThan(seenEarlier.getTime());
      expect(db.posting('provider-a', 'a')!.first_seen_at).toBe(firstSeen);
    });
  });

  describe('fetchPostings', () => {
    it('upserts provider results and returns the stored rows', async () => {
      const provider = new ProviderA(async () => [
        listing({
          id: 'a',
          url: 'javascript:alert(1)',
          location: 'Remote (EU)',
          description: 'x'.repeat(13_000),
          salaryMin: 99_999.6,
        }),
      ]);
      const { service } = buildHarness([provider]);

      const result = await service.fetchPostings([{ query: 'react' }]);

      expect(result.providerCalls).toBe(1);
      expect(result.failures).toEqual([]);
      expect(result.postings).toHaveLength(1);
      const [row] = result.postings;
      expect(row).toMatchObject({
        source: 'provider-a',
        external_id: 'a',
        url: '',
        is_remote: true,
        salary_min: 100_000,
        salary_max: null,
      });
      expect(row.description).toHaveLength(12_000);
      expect(row.content_hash).toBe(
        jobContentHash({
          title: row.title,
          company: row.company,
          description: row.description,
        }),
      );
    });

    it("stores a salary without a currency in the provider's default currency", async () => {
      const provider = Object.assign(
        new ProviderA(async () => [
          listing({ id: 'paid', url: 'https://x.com/paid', salaryMin: 50_000 }),
          listing({
            id: 'priced',
            url: 'https://x.com/priced',
            salaryMin: 60_000,
            salaryCurrency: 'USD',
          }),
          listing({ id: 'unpaid', url: 'https://x.com/unpaid' }),
        ]),
        { defaultSalaryCurrency: 'eur' },
      );
      const { service, db } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'react' }]);

      expect(db.posting('provider-a', 'paid')?.salary_currency).toBe('EUR');
      expect(db.posting('provider-a', 'priced')?.salary_currency).toBe('USD');
      expect(db.posting('provider-a', 'unpaid')?.salary_currency).toBeNull();
    });

    it('reports no providers as one not_configured failure', async () => {
      const { service } = buildHarness([]);

      await expect(
        service.fetchPostings([{ query: 'react' }]),
      ).resolves.toEqual({
        postings: [],
        copies: {},
        providerCalls: 0,
        failures: [{ provider: 'none', query: '', reason: 'not_configured' }],
        succeededTasks: 0,
      });
    });

    it('counts query-log hits and answers without jobs as succeeded tasks', async () => {
      const answering = new ProviderA(async () => []);
      const failing = new ProviderB(async () => {
        throw new JobProviderError('provider-b', 'timeout', 'slow');
      });
      const { service } = buildHarness([answering, failing]);

      const first = await service.fetchPostings([
        { query: 'react' },
        { query: 'vue' },
      ]);
      const logged = await service.fetchPostings([{ query: 'react' }]);

      expect(first).toMatchObject({ postings: [], succeededTasks: 2 });
      expect(first.failures).toHaveLength(2);
      // provider-a answers from the query log, provider-b fails again.
      expect(logged).toMatchObject({ providerCalls: 1, succeededTasks: 1 });
      expect(answering.search).toHaveBeenCalledTimes(2);
    });
  });

  describe('partial results (fetchPostings onPartial)', () => {
    const START = new Date('2026-11-08T12:00:00.000Z').getTime();
    type PartialResult = Pick<FetchPostingsResult, 'postings' | 'copies'>;

    beforeEach(() => {
      jest.useFakeTimers({
        now: START,
        doNotFake: ['nextTick', 'setImmediate'],
      });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    /** A promise a test settles by hand. */
    function gate() {
      let open!: () => void;
      const opened = new Promise<void>((resolve) => {
        open = resolve;
      });
      return { opened, open };
    }

    /** One distinct listing of `source` per id (no two merge in deduplication). */
    const jobOfSource = (source: string, id: string) =>
      listing({
        id,
        title: `Engineer ${id}`,
        company: `Company ${id}`,
        url: `https://x.com/${source}/${id}`,
        source,
      });

    const idsOf = (partial: PartialResult): string[] =>
      partial.postings.map((posting) => posting.external_id);

    /** A provider whose answer to each query waits for that query's gate. */
    function gatedProvider(queries: string[]) {
      const gates = Object.fromEntries(queries.map((query) => [query, gate()]));
      const provider = new ProviderA(async (query) => {
        await gates[query.query].opened;
        return [jobOfSource('provider-a', query.query)];
      });
      return { provider, gates };
    }

    it('delivers what a fast provider found before a slow one answers, and the final result is the same', async () => {
      const slowGate = gate();
      const fast = new ProviderA(async () => [
        jobOfSource('provider-a', 'fast-1'),
      ]);
      const slow = new ProviderB(async () => {
        await slowGate.opened;
        return [jobOfSource('provider-b', 'slow-1')];
      });
      const { service } = buildHarness([fast, slow]);
      const partials: string[][] = [];

      const search = service.fetchPostings([{ query: 'react' }], {
        onPartial: async (partial) => {
          partials.push(idsOf(partial));
        },
      });
      await flush();
      expect(partials).toEqual([['fast-1']]);

      slowGate.open();
      const result = await search;

      const plain = await buildHarness([
        new ProviderA(async () => [jobOfSource('provider-a', 'fast-1')]),
        new ProviderB(async () => [jobOfSource('provider-b', 'slow-1')]),
      ]).service.fetchPostings([{ query: 'react' }]);
      expect(idsOf(result)).toEqual(['fast-1', 'slow-1']);
      expect(idsOf(result)).toEqual(idsOf(plain));
      expect(result.copies).toEqual(plain.copies);
      expect(result).toMatchObject({
        providerCalls: plain.providerCalls,
        failures: plain.failures,
        succeededTasks: plain.succeededTasks,
      });
    });

    it('folds answers that come while it waits into one partial, spaced PARTIAL_RESULTS_INTERVAL_MS apart', async () => {
      const { provider, gates } = gatedProvider(['a', 'b', 'c', 'd']);
      const { service } = buildHarness([provider]);
      const partials: Array<{ at: number; ids: string[] }> = [];

      const search = service.fetchPostings(
        ['a', 'b', 'c', 'd'].map((query) => ({ query })),
        {
          onPartial: async (partial) => {
            partials.push({ at: Date.now() - START, ids: idsOf(partial) });
          },
        },
      );
      gates.a.open();
      await flush();
      // The first at once.
      expect(partials).toEqual([{ at: 0, ids: ['a'] }]);

      gates.b.open();
      gates.c.open();
      await flush();
      await jest.advanceTimersByTimeAsync(PARTIAL_RESULTS_INTERVAL_MS - 1);
      expect(partials).toHaveLength(1);

      await jest.advanceTimersByTimeAsync(1);
      expect(partials).toEqual([
        { at: 0, ids: ['a'] },
        { at: PARTIAL_RESULTS_INTERVAL_MS, ids: ['a', 'b', 'c'] },
      ]);

      gates.d.open();
      await search;
    });

    it('runs one partial at a time: an answer meanwhile waits for it, then for the interval', async () => {
      const { provider, gates } = gatedProvider(['a', 'b', 'c']);
      const { service } = buildHarness([provider]);
      const calls: string[][] = [];
      const holds = [gate(), gate()];

      const search = service.fetchPostings(
        ['a', 'b', 'c'].map((query) => ({ query })),
        {
          onPartial: async (partial) => {
            calls.push(idsOf(partial));
            await holds[calls.length - 1]?.opened;
          },
        },
      );
      gates.a.open();
      await flush();
      expect(calls).toEqual([['a']]);

      // The interval passes while the first call is still running.
      gates.b.open();
      await flush();
      await jest.advanceTimersByTimeAsync(PARTIAL_RESULTS_INTERVAL_MS * 3);
      expect(calls).toHaveLength(1);

      holds[0].open();
      await flush();
      expect(calls).toEqual([['a'], ['a', 'b']]);

      holds[1].open();
      gates.c.open();
      await search;
    });

    it('delivers no partial after fetchPostings resolves, and cancels a waiting one', async () => {
      const { provider, gates } = gatedProvider(['a', 'b']);
      const { service } = buildHarness([provider]);
      const partials: string[][] = [];

      const search = service.fetchPostings(
        ['a', 'b'].map((query) => ({ query })),
        {
          onPartial: async (partial) => {
            partials.push(idsOf(partial));
          },
        },
      );
      gates.a.open();
      await flush();
      // Waiting for the interval when the last answer arrives.
      gates.b.open();
      const result = await search;

      expect(idsOf(result)).toEqual(['a', 'b']);
      await jest.advanceTimersByTimeAsync(PARTIAL_RESULTS_INTERVAL_MS * 5);
      expect(partials).toEqual([['a']]);
    });

    it('waits for a partial in flight before it resolves', async () => {
      const { provider, gates } = gatedProvider(['a', 'b']);
      const { service } = buildHarness([provider]);
      const hold = gate();
      const delivered = jest.fn();

      const search = service.fetchPostings(
        ['a', 'b'].map((query) => ({ query })),
        {
          onPartial: async () => {
            await hold.opened;
            delivered();
          },
        },
      );
      gates.a.open();
      await flush();
      gates.b.open();
      let resolved = false;
      void search.then(() => {
        resolved = true;
      });
      await flush();
      expect(resolved).toBe(false);

      hold.open();
      await search;
      expect(delivered).toHaveBeenCalledTimes(1);
      expect(resolved).toBe(true);
    });

    it('logs a failing callback and still returns the whole result', async () => {
      const { provider, gates } = gatedProvider(['a', 'b']);
      const { service, logger } = buildHarness([provider]);

      const search = service.fetchPostings(
        ['a', 'b'].map((query) => ({ query })),
        {
          onPartial: () => Promise.reject(new Error('inbox write failed')),
        },
      );
      gates.a.open();
      await flush();
      gates.b.open();
      const result = await search;

      expect(idsOf(result)).toEqual(['a', 'b']);
      expect(result.failures).toEqual([]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('inbox write failed'),
      );
    });

    it('logs a failed provider once, with the final result, however many partials read it', async () => {
      const { provider, gates } = gatedProvider(['a', 'b', 'c']);
      const failing = new ProviderB(async () => {
        throw new Error('provider down');
      });
      const { service, logger } = buildHarness([provider, failing]);
      const onPartial = jest.fn(async () => undefined);

      const search = service.fetchPostings(
        ['a', 'b', 'c'].map((query) => ({ query })),
        { onPartial },
      );
      gates.a.open();
      await flush();
      gates.b.open();
      await flush();
      await jest.advanceTimersByTimeAsync(PARTIAL_RESULTS_INTERVAL_MS);
      gates.c.open();
      await search;

      expect(onPartial.mock.calls.length).toBeGreaterThanOrEqual(2);
      const failed = logger.warn.mock.calls.filter(([line]) =>
        String(line).includes('Provider provider-b failed for query "a"'),
      );
      expect(failed).toHaveLength(1);
    });

    it('reads the query-log postings once, not again for each partial and the final result', async () => {
      const db = new FakePostingsDb();
      await buildHarness(
        [new ProviderA(async () => [jobOfSource('provider-a', 'logged-1')])],
        db,
      ).service.fetchPostings([{ query: 'react' }]);
      const slowGate = gate();
      const slow = new ProviderB(async () => {
        await slowGate.opened;
        return [jobOfSource('provider-b', 'slow-1')];
      });
      const { service } = buildHarness(
        [new ProviderA(async () => []), slow],
        db,
      );
      const findByIds = jest.spyOn(JobPostingsService.prototype, 'findByIds');
      const partials: string[][] = [];

      try {
        const search = service.fetchPostings([{ query: 'react' }], {
          onPartial: async (partial) => {
            partials.push(idsOf(partial));
          },
        });
        await flush();
        expect(partials).toEqual([['logged-1']]);
        slowGate.open();
        const result = await search;

        expect(idsOf(result)).toEqual(['logged-1', 'slow-1']);
        expect(findByIds).toHaveBeenCalledTimes(1);
      } finally {
        findByIds.mockRestore();
      }
    });

    it('includes the further pages of a paging provider in later partials and the final result', async () => {
      const provider = new PagedProvider(async (query, page) =>
        pageOf(query.query, page, { hasMore: page < 3 }),
      );
      const { service } = buildHarness([provider]);
      const partials: string[][] = [];
      const run = { budgetUserId: 'auth0|partial-user' };

      const result = await service.fetchPostings([{ query: 'react' }], {
        ...run,
        onPartial: async (partial) => {
          partials.push(idsOf(partial));
        },
      });

      const plain = await buildHarness([
        new PagedProvider(async (query, page) =>
          pageOf(query.query, page, { hasMore: page < 3 }),
        ),
      ]).service.fetchPostings([{ query: 'react' }], run);
      expect(idsOf(result)).toHaveLength(6);
      expect(idsOf(result)).toEqual(idsOf(plain));
      expect(partials[0].slice(0, 2)).toEqual(['react-1-1', 'react-1-2']);
      for (const partial of partials) {
        expect(idsOf(result)).toEqual(expect.arrayContaining(partial));
      }
    });

    it('is not used by the public board search', async () => {
      const provider = new ProviderA(async () => [
        jobOfSource('provider-a', 'a'),
      ]);
      const { service } = buildHarness([provider]);
      const onPartial = jest.fn().mockResolvedValue(undefined);

      const board = await service.search([{ query: 'react' }], { onPartial });

      expect(board.total).toBe(1);
      expect(onPartial).not.toHaveBeenCalled();
    });
  });

  describe('sortListings', () => {
    const jobs = [
      listing({ id: 'old', postedDate: daysAgo(20) }),
      listing({ id: 'undated', postedDate: new Date('not a date') }),
      listing({ id: 'new', postedDate: daysAgo(1) }),
      listing({ id: 'mid', postedDate: daysAgo(10) }),
    ];

    it('keeps provider order for relevance (the default)', () => {
      const { service } = buildHarness([]);

      expect(service.sortListings(jobs)).toBe(jobs);
      expect(service.sortListings(jobs, 'relevance')).toBe(jobs);
    });

    it('sorts by postedDate newest first, undated last, without mutating the input', () => {
      const { service } = buildHarness([]);
      const before = jobs.map((job) => job.id);

      const sorted = service.sortListings(jobs, 'date');

      expect(sorted.map((job) => job.id)).toEqual([
        'new',
        'mid',
        'old',
        'undated',
      ]);
      expect(jobs.map((job) => job.id)).toEqual(before);
    });

    it('is applied by search before pagination, undated postings last', async () => {
      const provider = new ProviderA(async () =>
        jobs.map((job, index) => ({ ...job, url: `https://x.com/${index}` })),
      );
      const { service } = buildHarness([provider]);

      const result = await service.search([{ query: 'q' }], {
        sort: 'date',
        limit: 4,
      });

      expect(result.jobs.map((job) => job.id)).toEqual([
        'new',
        'mid',
        'old',
        'undated',
      ]);
      expect(result.total).toBe(4);
    });
  });

  describe('paginate', () => {
    const many = Array.from({ length: 7 }, (_unused, index) =>
      listing({ id: `p${index}` }),
    );

    it('slices a page and reports total and hasMore', () => {
      const { service } = buildHarness([]);

      expect(service.paginate(many, 2, 3)).toEqual({
        jobs: many.slice(2, 5),
        total: 7,
        offset: 2,
        limit: 3,
        hasMore: true,
      });
      expect(service.paginate(many, 4, 3).hasMore).toBe(false);
    });

    it('defaults and clamps offset and limit', () => {
      const { service } = buildHarness([]);

      expect(service.paginate(many)).toMatchObject({
        offset: 0,
        limit: DEFAULT_PAGE_SIZE,
      });
      expect(service.paginate(many, -3, 999)).toMatchObject({
        offset: 0,
        limit: MAX_PAGE_SIZE,
      });
    });
  });

  describe('a page of stored postings (a warm board site)', () => {
    /** A stored row of `listing`, as the board index job wrote it. */
    function storedRow(
      id: string,
      data: Partial<JobListing>,
      complete = true,
    ): JobPosting {
      const at = daysAgo(1);
      const posting = listingToPostingData(listing(data), at)!;
      return {
        id,
        first_seen_at: at,
        created_at: at,
        updated_at: at,
        ...posting,
        description_complete: complete,
        salary_min_usd: null,
        salary_max_usd: null,
      };
    }

    it('uses the rows as they are, with no upsert, keeps the filters, and logs the query', async () => {
      const recent = storedRow('stored-1', {
        id: 'gh-1',
        source: 'greenhouse',
        url: 'https://x.com/gh-1',
      });
      const old = storedRow('stored-2', {
        id: 'gh-2',
        source: 'greenhouse',
        url: 'https://x.com/gh-2',
        postedDate: daysAgo(DEFAULT_MAX_POSTING_AGE_DAYS + 15),
      });
      const usOnly = storedRow('stored-3', {
        id: 'gh-3',
        source: 'greenhouse',
        url: 'https://x.com/gh-3',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['US'],
      });
      const provider = new PagedProvider(
        async () => ({
          listings: [recent, old, usOnly].map(postingToListing),
          postings: [recent, old, usOnly],
          hasMore: false,
        }),
        'greenhouse',
      );
      const { service, db } = buildHarness([provider]);

      const result = await service.fetchPostings([
        { query: 'react', filters: { country: 'AR' } },
      ]);

      // An old posting is kept; one not open to the Location is not.
      expect(result.postings).toEqual([recent, old]);
      expect(db.jobPosting.upsert).not.toHaveBeenCalled();
      expect(db.postings).toEqual([]);
      expect(db.fetches).toEqual([
        expect.objectContaining({
          source: 'greenhouse',
          query_key: 'react',
          filter_key: `country=AR${PARTIAL_FILTER_KEY_SUFFIX}`,
          posting_ids: ['stored-1', 'stored-2'],
        }),
      ]);
    });

    it("pages on through stored postings whatever their age (no quota), where a paid page's age ends the paging", async () => {
      const run = { budgetUserId: 'auth0|stored-paging-user' };
      /** Page `page` of 2 postings posted 45 days ago, as stored rows or not. */
      const oldPage = (page: number, stored: boolean): ProviderPage => {
        const rows = [1, 2].map((n) =>
          storedRow(`stored-${page}-${n}`, {
            id: `gh-${page}-${n}`,
            source: 'greenhouse',
            title: `Engineer greenhouse ${page} ${n}`,
            url: `https://x.com/gh-${page}-${n}`,
            postedDate: daysAgo(45),
          }),
        );
        return {
          listings: rows.map(postingToListing),
          ...(stored ? { postings: rows } : {}),
          hasMore: true,
          newestPostedAt: daysAgo(45),
        };
      };
      const board = new PagedProvider(
        async (_query, page) => oldPage(page, true),
        'greenhouse',
      );
      const paid = new PagedProvider(
        async (_query, page) => oldPage(page, false),
        'greenhouse',
      );

      const fromBoard = await buildHarness([board]).service.fetchPostings(
        [{ query: 'engineer' }],
        run,
      );
      await buildHarness([paid]).service.fetchPostings(
        [{ query: 'engineer' }],
        run,
      );

      expect(board.searchPage).toHaveBeenCalledTimes(
        DEFAULT_MAX_PAGES_PER_QUERY,
      );
      expect(fromBoard.postings).toHaveLength(2 * DEFAULT_MAX_PAGES_PER_QUERY);
      expect(paid.searchPage).toHaveBeenCalledTimes(1);
    });
  });

  describe('getJob', () => {
    it('never serves a pasted (manual) posting, even when it is stored', async () => {
      const { service, db } = buildHarness([]);
      await new JobPostingsService(
        db as never,
        makeLogger() as never,
        {
          toUsd: () => null,
        } as never,
      ).upsertListings([listing({ id: 'pasted', source: 'manual' })]);
      expect(db.postings).toHaveLength(1);

      await expect(service.getJob('manual', 'pasted')).resolves.toBeNull();
    });

    it('serves a posting stored by an earlier search without a provider call', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'abc', url: 'https://x.com/abc', source: 'provider-a' }),
      ]);
      const { service } = buildHarness([provider]);
      await service.search([{ query: 'react' }]);

      const job = await service.getJob('provider-a', 'abc');

      expect(job).toMatchObject({ id: 'abc', source: 'provider-a' });
      expect(provider.getJob).not.toHaveBeenCalled();
    });

    it('serves a posting another instance stored (restart safety)', async () => {
      const db = new FakePostingsDb();
      const searcher = buildHarness(
        [
          new ProviderA(async () => [
            listing({ id: 'abc', url: 'https://x.com/abc' }),
          ]),
        ],
        db,
      );
      await searcher.service.search([{ query: 'react' }]);
      const provider = new ProviderA(async () => []);
      const reader = buildHarness([provider], db);

      await expect(reader.service.getJob('provider-a', 'abc')).resolves.toEqual(
        expect.objectContaining({ id: 'abc' }),
      );
      expect(provider.getJob).not.toHaveBeenCalled();
    });

    it('serves a merged duplicate under its own provider id', async () => {
      const shared = 'https://boards.example.com/jobs/42';
      const providerA = new ProviderA(async () => [
        listing({ id: 'shared-a', url: shared, source: 'provider-a' }),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'shared-b', url: shared, source: 'provider-b' }),
      ]);
      const { service } = buildHarness([providerA, providerB]);
      await service.search([{ query: 'react' }]);

      const job = await service.getJob('PROVIDER-B', 'shared-b');

      expect(job).toMatchObject({ id: 'shared-b', source: 'provider-b' });
      expect(providerB.getJob).not.toHaveBeenCalled();
    });

    it('calls the provider for an unknown posting and upserts it', async () => {
      const provider = new ProviderA(
        async () => [],
        async (id) => listing({ id, url: 'https://x.com/remote-1' }),
      );
      const { service, db } = buildHarness([provider]);

      const first = await service.getJob('provider-a', 'remote-1');
      const second = await service.getJob('provider-a', 'remote-1');

      expect(first).toMatchObject({ id: 'remote-1', source: 'provider-a' });
      expect(second).toEqual(first);
      expect(db.posting('provider-a', 'remote-1')).toBeDefined();
      expect(provider.getJob).toHaveBeenCalledTimes(1);
      expect(provider.getJob).toHaveBeenCalledWith('remote-1', CALL_OPTIONS);
    });

    it('returns null and stores nothing when the provider does not know the id', async () => {
      const provider = new ProviderA(async () => []);
      const { service, db } = buildHarness([provider]);

      await expect(service.getJob('provider-a', 'nope')).resolves.toBeNull();
      expect(db.postings).toHaveLength(0);
    });

    it('throws UnknownJobSourceError for an unregistered source with nothing stored', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await expect(service.getJob('nope', 'x')).rejects.toBeInstanceOf(
        UnknownJobSourceError,
      );
      expect(provider.getJob).not.toHaveBeenCalled();
    });

    it('does not serve a board posting still waiting for its text', async () => {
      const provider = new StubProvider('greenhouse', async () => []);
      const db = new FakePostingsDb();
      await buildHarness(
        [
          new StubProvider('greenhouse', async () => [
            listing({ id: 'gh-1', source: 'greenhouse' }),
            listing({ id: 'gh-2', source: 'greenhouse', url: 'https://x/2' }),
          ]),
        ],
        db,
      ).service.fetchPostings([{ query: 'react' }]);
      db.posting('greenhouse', 'gh-2')!.description_complete = false;
      const { service } = buildHarness([provider], db);

      await expect(service.getJob('greenhouse', 'gh-1')).resolves.toMatchObject(
        { id: 'gh-1' },
      );
      await expect(service.getJob('greenhouse', 'gh-2')).resolves.toBeNull();
      expect(provider.getJob).toHaveBeenCalledTimes(1);
      expect(provider.getJob).toHaveBeenCalledWith('gh-2', CALL_OPTIONS);
    });

    it('serves an excerpt-only posting of another source', async () => {
      const db = new FakePostingsDb();
      await buildHarness(
        [
          new ProviderA(async () => [
            listing({ id: 'cj-1', descriptionComplete: false }),
          ]),
        ],
        db,
      ).service.fetchPostings([{ query: 'react' }]);
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider], db);

      await expect(service.getJob('provider-a', 'cj-1')).resolves.toMatchObject(
        { id: 'cj-1', descriptionComplete: false },
      );
      expect(provider.getJob).not.toHaveBeenCalled();
    });

    it('serves a stored posting whose provider is not registered (retired or disabled)', async () => {
      const retired = new StubProvider('retired', async () => [
        listing({ id: 'old-1', source: 'retired' }),
      ]);
      const db = new FakePostingsDb();
      await buildHarness([retired], db).service.fetchPostings([
        { query: 'react' },
      ]);
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider], db);

      await expect(service.getJob(' Retired ', 'old-1')).resolves.toMatchObject(
        { id: 'old-1', source: 'retired' },
      );
      expect(retired.getJob).not.toHaveBeenCalled();
      expect(provider.getJob).not.toHaveBeenCalled();
    });

    it('rethrows a JobProviderError from the provider', async () => {
      const failure = new JobProviderError(
        'provider-a',
        'rate_limited',
        '429',
        {
          status: 429,
        },
      );
      const provider = new ProviderA(
        async () => [],
        async () => {
          throw failure;
        },
      );
      const { service } = buildHarness([provider]);

      await expect(service.getJob('provider-a', 'x')).rejects.toBe(failure);
    });

    it('wraps any other provider error in a JobProviderError', async () => {
      const provider = new ProviderA(
        async () => [],
        async () => {
          throw new TypeError('bad payload');
        },
      );
      const { service } = buildHarness([provider]);

      await expect(service.getJob('provider-a', 'x')).rejects.toMatchObject({
        name: 'JobProviderError',
        provider: 'provider-a',
        kind: 'http',
        message: 'bad payload',
      });
    });

    it('times out a hanging provider', async () => {
      const provider = new ProviderA(
        async () => [],
        () => new Promise<JobListing | null>(() => {}),
      );
      const { service } = buildHarness([provider]);

      await expect(
        service.getJob('provider-a', 'x', { providerTimeoutMs: 10 }),
      ).rejects.toMatchObject({ kind: 'timeout', provider: 'provider-a' });
    });
  });

  describe('countProviderMisses', () => {
    it('counts every (provider, distinct query) pair before anything is logged', async () => {
      const { service } = buildHarness([
        new ProviderA(async () => []),
        new ProviderB(async () => []),
      ]);

      await expect(
        service.countProviderMisses(['react', ' React ', 'vue', '  ']),
      ).resolves.toBe(4);
    });

    it('leaves out the pairs a search just logged, per remote filter', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'react' }]);

      await expect(service.countProviderMisses(['react', 'vue'])).resolves.toBe(
        1,
      );
      await expect(
        service.countProviderMisses(['react', 'vue'], { remote: true }),
      ).resolves.toBe(2);
      await expect(
        service.countProviderMisses(['react', 'vue'], { remote: false }),
      ).resolves.toBe(1);
    });

    it('agrees with the provider calls the next fetch makes', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);
      await service.fetchPostings([{ query: 'react' }]);

      const predicted = await service.countProviderMisses(['react', 'vue']);
      const { providerCalls } = await service.fetchPostings([
        { query: 'react' },
        { query: 'vue' },
      ]);

      expect(providerCalls).toBe(predicted);
    });

    it('counts every pair on refresh', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);
      await service.fetchPostings([{ query: 'react' }]);

      await expect(
        service.countProviderMisses(['react', 'vue'], null, true),
      ).resolves.toBe(2);
    });

    it("counts a metered provider's fresh entries as hits on refresh", async () => {
      const free = new ProviderA(async () => []);
      const metered = Object.assign(new ProviderB(async () => []), {
        metered: true,
      });
      const { service } = buildHarness([free, metered]);
      await service.fetchPostings([{ query: 'react' }]);

      await expect(
        service.countProviderMissesBySource(['react', 'vue'], null, true),
      ).resolves.toEqual({ 'provider-a': 2, 'provider-b': 1 });
    });

    it('is 0 with no registered provider', async () => {
      const { service } = buildHarness([]);

      await expect(service.countProviderMisses(['react'])).resolves.toBe(0);
    });

    it('counts every (provider, query, Location) triple and agrees with the fetch', async () => {
      const providerA = new ProviderA(async () => []);
      const providerB = Object.assign(new ProviderB(async () => []), {
        queryLogTtlMs: 6 * 60 * 60 * 1000,
      });
      const { service, db } = buildHarness([providerA, providerB]);
      const locations = ['AR', 'BR', 'ar'];

      await expect(
        service.countProviderMisses(['react', 'vue'], null, false, locations),
      ).resolves.toBe(2 * 2 * 2);

      await service.fetchPostings(searchesPerLocation(['react'], null, ['AR']));
      db.ageQueryLog(QUERY_LOG_TTL_MS + 1000);

      const predicted = await service.countProviderMisses(
        ['react', 'vue'],
        null,
        false,
        locations,
      );
      // Provider B's AR entry is still fresh under its 6 h TTL.
      expect(predicted).toBe(8 - 1);
      const { providerCalls } = await service.fetchPostings(
        searchesPerLocation(['react', 'vue'], null, locations),
      );
      expect(providerCalls).toBe(predicted);
    });
  });

  describe('searchesPerLocation', () => {
    it('runs each query once per valid Location, with the remote filter', () => {
      expect(
        searchesPerLocation(['react', 'go'], { remote: true }, [
          'AR',
          'ZZ',
          'BR',
          'AR',
        ]),
      ).toEqual([
        { query: 'react', filters: { remote: true, country: 'AR' } },
        { query: 'react', filters: { remote: true, country: 'BR' } },
        { query: 'go', filters: { remote: true, country: 'AR' } },
        { query: 'go', filters: { remote: true, country: 'BR' } },
      ]);
    });

    it('runs each query once without a country when there is no Location', () => {
      expect(searchesPerLocation(['react'], { remote: false })).toEqual([
        { query: 'react' },
      ]);
      expect(searchesPerLocation(['react'], { remote: true }, [])).toEqual([
        { query: 'react', filters: { remote: true } },
      ]);
      expect(locationFilters(null)).toEqual([{}]);
    });
  });

  describe('getListingTerms', () => {
    it('reads the terms of a registered provider and defaults for others', () => {
      const attributed = Object.assign(new ProviderA(async () => []), {
        attributionName: 'Board',
        syndicationAllowed: false,
      });
      const { service } = buildHarness([attributed]);

      expect(service.getListingTerms('provider-a')).toEqual({
        attributionName: 'Board',
        syndicationAllowed: false,
      });
      expect(service.getListingTerms('jsearch')).toEqual({
        attributionName: null,
        syndicationAllowed: false,
      });
    });
  });

  describe('reserveProviderCalls', () => {
    const USER = 'auth0|budget-user';
    let now: number;

    beforeEach(() => {
      now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('rejects calls past the user budget and counts none of them', () => {
      const { service } = buildHarness([]);

      service.reserveProviderCalls(USER, { a: PROVIDER_BUDGET_MAX_CALLS - 1 });
      expect(() => service.reserveProviderCalls(USER, { a: 2 })).toThrow(
        ProviderBudgetExceededError,
      );
      expect(() => service.reserveProviderCalls(USER, { a: 1 })).not.toThrow();
      expect(() => service.reserveProviderCalls(USER, { a: 1 })).toThrow(
        ProviderBudgetExceededError,
      );
    });

    it('does not budget anonymous or empty reservations', () => {
      const { service } = buildHarness([]);

      expect(() =>
        service.reserveProviderCalls(undefined, {
          a: PROVIDER_BUDGET_MAX_CALLS + 5,
        }),
      ).not.toThrow();
      service.reserveProviderCalls(USER, { a: PROVIDER_BUDGET_MAX_CALLS });
      expect(() => service.reserveProviderCalls(USER, { a: 0 })).not.toThrow();
    });

    it('keeps budgets per user', () => {
      const { service } = buildHarness([]);

      service.reserveProviderCalls(USER, { a: PROVIDER_BUDGET_MAX_CALLS });

      expect(() =>
        service.reserveProviderCalls('auth0|someone-else', { a: 1 }),
      ).not.toThrow();
    });

    it('starts a new window after 10 minutes and reports when to retry', () => {
      const { service } = buildHarness([]);
      service.reserveProviderCalls(USER, { a: PROVIDER_BUDGET_MAX_CALLS });

      now += 60_000;
      let error: unknown;
      try {
        service.reserveProviderCalls(USER, { a: 1 });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(ProviderBudgetExceededError);
      expect((error as ProviderBudgetExceededError).retryAfterSeconds).toBe(
        (PROVIDER_BUDGET_WINDOW_MS - 60_000) / 1000,
      );

      now += PROVIDER_BUDGET_WINDOW_MS;
      expect(() => service.reserveProviderCalls(USER, { a: 1 })).not.toThrow();
    });

    it('keeps a budget per provider and counts nothing when any is exceeded', () => {
      const { service } = buildHarness([]);
      service.reserveProviderCalls(USER, { a: PROVIDER_BUDGET_MAX_CALLS });

      // Provider b has its own budget.
      expect(() =>
        service.reserveProviderCalls(USER, { b: PROVIDER_BUDGET_MAX_CALLS }),
      ).not.toThrow();
      expect(() => service.reserveProviderCalls(USER, { a: 1, c: 5 })).toThrow(
        ProviderBudgetExceededError,
      );
      // c was not counted by the refused reservation.
      expect(() =>
        service.reserveProviderCalls(USER, { c: PROVIDER_BUDGET_MAX_CALLS }),
      ).not.toThrow();
    });

    it('reads the per-provider cap from JOBS_PROVIDER_BUDGET_MAX_CALLS', () => {
      const original = process.env.JOBS_PROVIDER_BUDGET_MAX_CALLS;
      process.env.JOBS_PROVIDER_BUDGET_MAX_CALLS = '5';
      try {
        const { service } = buildHarness([]);
        service.reserveProviderCalls(USER, { a: 5 });
        expect(() => service.reserveProviderCalls(USER, { a: 1 })).toThrow(
          ProviderBudgetExceededError,
        );
      } finally {
        if (original === undefined) {
          delete process.env.JOBS_PROVIDER_BUDGET_MAX_CALLS;
        } else {
          process.env.JOBS_PROVIDER_BUDGET_MAX_CALLS = original;
        }
      }
    });

    it('tracks a bounded number of users, forgetting the least recently active', () => {
      const { service } = buildHarness([]);
      service.reserveProviderCalls(USER, { a: PROVIDER_BUDGET_MAX_CALLS });

      for (let i = 0; i < PROVIDER_BUDGET_MAX_USERS; i++) {
        service.reserveProviderCalls(`u-${i}`, { a: 1 });
      }

      // USER's exhausted budget was evicted, so USER starts over.
      expect(() => service.reserveProviderCalls(USER, { a: 1 })).not.toThrow();
    });
  });

  describe('Location eligibility', () => {
    const reachListings = () => [
      listing({
        id: 'latam',
        url: 'https://a.com/1',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['AR', 'CL'],
      }),
      listing({
        id: 'mexico-only',
        url: 'https://a.com/2',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['MX'],
      }),
      listing({
        id: 'worldwide',
        url: 'https://a.com/3',
        isRemote: true,
        remoteScope: 'worldwide',
      }),
      listing({
        id: 'unknown',
        url: 'https://a.com/4',
        isRemote: true,
        remoteScope: 'unknown',
      }),
      listing({
        id: 'on-site',
        url: 'https://a.com/5',
        isRemote: false,
        country: 'MX',
      }),
    ];

    it('drops listings restricted to other countries before storing them', async () => {
      const provider = new ProviderA(async () => reachListings());
      const { service, db } = buildHarness([provider]);

      const result = await service.fetchPostings([
        { query: 'react', filters: { country: 'CL' } },
      ]);

      expect(result.postings.map((row) => row.external_id)).toEqual([
        'latam',
        'worldwide',
        'unknown',
        'on-site',
      ]);
      expect(db.postings.map((row) => row.external_id)).not.toContain(
        'mexico-only',
      );
      expect(db.fetches[0].posting_ids).toHaveLength(4);
    });

    it('drops them from older query-log entries too', async () => {
      const provider = new ProviderA(async () => reachListings());
      const { service, db } = buildHarness([provider]);
      await service.fetchPostings([{ query: 'react' }]);
      // An entry for Chile logged before the rule, holding every posting.
      db.fetches.push({
        ...db.fetches[0],
        id: 'old-chile-entry',
        filter_key: 'country=CL',
      });
      provider.search.mockClear();

      const result = await service.fetchPostings([
        { query: 'react', filters: { country: 'CL' } },
      ]);

      expect(provider.search).not.toHaveBeenCalled();
      expect(result.postings.map((row) => row.external_id)).toEqual([
        'latam',
        'worldwide',
        'unknown',
        'on-site',
      ]);
    });

    it('keeps every listing of a search without a Location', async () => {
      const provider = new ProviderA(async () => reachListings());
      const { service } = buildHarness([provider]);

      const result = await service.fetchPostings([{ query: 'react' }]);

      expect(result.postings).toHaveLength(5);
    });
  });

  describe('a loose search', () => {
    /** What Workable answered for "frontend junior": a word anywhere is enough. */
    const looseListings = () => [
      listing({ id: 'frontend', title: 'Junior Frontend Developer' }),
      listing({
        id: 'unrelated',
        title: 'Remote Public Accountant for an Accounting Firm',
      }),
      listing({ id: 'senior', title: 'Senior Front-End Engineer' }),
      listing({ id: 'copywriter', title: 'Copywriter' }),
      listing({ id: 'junior', title: 'Junior Accountant' }),
    ];
    const loose = <P extends JobProvider>(provider: P): P =>
      Object.assign(provider, { looseSearch: true });

    it('shows only the listings whose title has a search word, and stores and logs them all', async () => {
      const provider = loose(new ProviderA(async () => looseListings()));
      const { service, db } = buildHarness([provider]);

      const result = await service.fetchPostings([
        { query: 'frontend junior' },
      ]);

      expect(result.postings.map((row) => row.external_id)).toEqual([
        'frontend',
        'senior',
        'junior',
      ]);
      // Other searches share the stored postings and the query log.
      expect(db.postings).toHaveLength(5);
      expect(db.fetches[0].posting_ids).toHaveLength(5);
    });

    it('keeps a job one query found when another query of the search names it', async () => {
      const provider = loose(
        new ProviderA(async (query) =>
          query.query === 'backend junior'
            ? [
                listing({ id: 'full-stack', title: 'Full-Stack Developer' }),
                listing({
                  id: 'media',
                  title: 'Media Buyer (iGaming)',
                  url: 'https://example.com/jobs/media',
                }),
              ]
            : [],
        ),
      );
      const { service } = buildHarness([provider]);

      const result = await service.fetchPostings([
        { query: 'backend junior' },
        { query: 'junior developer' },
      ]);

      expect(result.postings.map((row) => row.external_id)).toEqual([
        'full-stack',
      ]);
    });

    it('keeps every listing of a provider whose search is not loose', async () => {
      const provider = new ProviderA(async () => looseListings());
      const { service } = buildHarness([provider]);

      const result = await service.fetchPostings([
        { query: 'frontend junior' },
      ]);

      expect(result.postings).toHaveLength(5);
    });

    it('keeps a job found by one query and named by another, from the query log too', async () => {
      const provider = loose(
        new ProviderA(async (query) =>
          query.query === 'backend junior'
            ? [
                listing({ id: 'full-stack', title: 'Full-Stack Developer' }),
                listing({
                  id: 'media',
                  title: 'Media Buyer (iGaming)',
                  url: 'https://example.com/jobs/media',
                }),
              ]
            : [],
        ),
      );
      const { service } = buildHarness([provider]);
      // Logged by a search of "backend junior" alone: every row is logged.
      await service.fetchPostings([{ query: 'backend junior' }]);
      provider.search.mockClear();

      const result = await service.fetchPostings([
        { query: 'backend junior' },
        { query: 'junior developer' },
      ]);

      expect(provider.search).toHaveBeenCalledTimes(1);
      expect(provider.search.mock.calls[0][0].query).toBe('junior developer');
      expect(result.postings.map((row) => row.external_id)).toEqual([
        'full-stack',
      ]);
    });

    it('does not count common words such as "de" or "remote"', async () => {
      const provider = loose(
        new ProviderA(async () => [
          listing({ id: 'analyst', title: 'Analista de Datos Junior' }),
          listing({
            id: 'sales',
            title: 'Ejecutivo de Ventas',
            url: 'https://example.com/jobs/sales',
          }),
          listing({
            id: 'accountant',
            title: 'Remote Public Accountant for an Accounting Firm',
            url: 'https://example.com/jobs/accountant',
          }),
        ]),
      );
      const { service } = buildHarness([provider]);

      const result = await service.fetchPostings([
        { query: 'analista de datos' },
        { query: 'remote frontend' },
      ]);

      expect(result.postings.map((row) => row.external_id)).toEqual([
        'analyst',
      ]);
    });

    it('keeps every answer of a search with no word left (only "remote")', async () => {
      const provider = loose(new ProviderA(async () => looseListings()));
      const { service } = buildHarness([provider]);

      const result = await service.fetchPostings([{ query: 'remote' }]);

      expect(result.postings).toHaveLength(5);
    });

    it('keeps an unrelated job that another source also found, with every copy', async () => {
      // One job on two sites: the same link and title.
      const twin = {
        url: 'https://same.example/accountant',
        title: 'Remote Public Accountant for an Accounting Firm',
      };
      const providerA = loose(
        new ProviderA(async () => [listing({ id: 'a-1', ...twin })]),
      );
      const providerB = new ProviderB(async () => [
        listing({ id: 'b-1', source: 'provider-b', ...twin }),
      ]);
      const { service, db } = buildHarness([providerA, providerB]);

      const result = await service.fetchPostings([
        { query: 'frontend junior' },
      ]);

      const idOf = (externalId: string) =>
        db.postings.find((row) => row.external_id === externalId)?.id;
      expect(result.postings.map((row) => row.external_id)).toEqual(['a-1']);
      expect(result.copies).toEqual({
        [idOf('a-1') as string]: [idOf('b-1')],
      });
    });

    it('applies to answers read from the query log', async () => {
      const provider = new ProviderA(async () => looseListings());
      const { service } = buildHarness([provider]);
      // Logged before the provider's search counted as loose.
      await service.fetchPostings([{ query: 'frontend junior' }]);
      loose(provider);
      provider.search.mockClear();

      const result = await service.fetchPostings([
        { query: 'frontend junior' },
      ]);

      expect(provider.search).not.toHaveBeenCalled();
      expect(result.postings.map((row) => row.external_id)).toEqual([
        'frontend',
        'senior',
        'junior',
      ]);
    });

    it('reads every page and leaves out the unrelated rows of each', async () => {
      const offTopic = (page: number): ProviderPage => ({
        hasMore: true,
        listings: ['Accountant', 'Copywriter'].map((title) =>
          listing({
            id: `${title}-${page}`,
            title,
            url: `https://x.com/${title}/${page}`,
          }),
        ),
      });
      const provider = loose(
        new PagedProvider(async (_query, page) =>
          page < 3
            ? offTopic(page)
            : {
                hasMore: false,
                listings: [
                  listing({
                    id: 'match',
                    title: 'React Developer',
                    url: 'https://x.com/match',
                  }),
                ],
              },
        ),
      );
      const { service } = buildHarness([provider]);

      const result = await service.fetchPostings([{ query: 'react' }], {
        budgetUserId: 'auth0|loose-user',
      });

      expect(provider.searchPage).toHaveBeenCalledTimes(3);
      expect(result.postings.map((row) => row.external_id)).toEqual(['match']);
    });

    it('keeps the answer to a query with no word the rule reads (Greek)', async () => {
      const provider = loose(
        new ProviderA(async (query) =>
          query.query === 'react developer'
            ? []
            : [listing({ id: 'greek', title: 'Μηχανικός Λογισμικού' })],
        ),
      );
      const { service } = buildHarness([provider]);

      const result = await service.fetchPostings([
        { query: 'Μηχανικός Λογισμικού' },
        { query: 'react developer' },
      ]);

      expect(result.postings.map((row) => row.external_id)).toEqual(['greek']);
    });
  });

  describe('planning', () => {
    it('lets a 10-query, 3-Location draft through the budget of each of 3 providers', async () => {
      const { service } = buildHarness(
        ['himalayas', 'jobicy', 'careerjet'].map(
          (source) => new StubProvider(source, async () => []),
        ),
      );
      const queries = Array.from({ length: 10 }, (_, i) => `query ${i}`);
      const locations = ['AR', 'CL', 'UY'];

      const bySource = await service.countProviderMissesBySource(
        queries,
        null,
        false,
        locations,
        { hasClient: true },
      );

      expect(bySource).toEqual({ himalayas: 30, jobicy: 30, careerjet: 30 });
      await expect(
        service.countProviderMisses(queries, null, false, locations, {
          hasClient: true,
        }),
      ).resolves.toBe(90);
      expect(() =>
        service.reserveProviderCalls('auth0|draft-user', bySource),
      ).not.toThrow();
    });

    it('neither counts, runs nor logs searches a provider would answer without a request', async () => {
      const declining = Object.assign(
        new StubProvider('declining', async () => [
          listing({ id: 'd-1', source: 'declining' }),
        ]),
        {
          canSearch: (query: SearchQuery) => query.filters?.country !== 'GL',
        },
      );
      const clientOnly = Object.assign(
        new StubProvider('client-only', async () => []),
        { requiresClient: true },
      );
      const { service, db } = buildHarness([declining, clientOnly]);

      await expect(
        service.countProviderMissesBySource(['react'], null, false, [
          'AR',
          'GL',
        ]),
      ).resolves.toEqual({ declining: 1, 'client-only': 0 });
      await expect(
        service.countProviderMissesBySource(
          ['react'],
          null,
          false,
          ['AR', 'GL'],
          { hasClient: true },
        ),
      ).resolves.toEqual({ declining: 1, 'client-only': 2 });

      const result = await service.fetchPostings(
        searchesPerLocation(['react'], null, ['AR', 'GL']),
      );

      expect(declining.search).toHaveBeenCalledTimes(1);
      expect(declining.search).toHaveBeenCalledWith(
        { query: 'react', filters: { country: 'AR' } },
        CALL_OPTIONS,
      );
      expect(clientOnly.search).not.toHaveBeenCalled();
      expect(result.providerCalls).toBe(1);
      expect(db.fetches.map((row) => row.filter_key)).toEqual(['country=AR']);
    });
  });

  describe('end user context', () => {
    const client = { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (test)' };

    /** A provider that can only search for an identified end user. */
    function clientOnly(): StubProvider {
      return Object.assign(
        new StubProvider('needs-client', async () => [
          listing({ id: 'c-1', source: 'needs-client', url: 'https://c.x/1' }),
        ]),
        { requiresClient: true },
      );
    }

    it('passes the client to every provider call', async () => {
      const providerA = new ProviderA(async () => []);
      const needsClient = clientOnly();
      const { service } = buildHarness([providerA, needsClient]);

      await service.fetchPostings([{ query: 'react' }], { client });

      expect(providerA.search).toHaveBeenCalledWith(
        { query: 'react' },
        { ...CALL_OPTIONS, client },
      );
      expect(needsClient.search).toHaveBeenCalledWith(
        { query: 'react' },
        { ...CALL_OPTIONS, client },
      );
    });

    it('skips providers that require a client when there is none, logging nothing for them', async () => {
      const providerA = new ProviderA(async () => [listing({ id: 'a-1' })]);
      const needsClient = clientOnly();
      const { service, db } = buildHarness([providerA, needsClient]);

      const result = await service.fetchPostings([{ query: 'react' }]);

      expect(needsClient.search).not.toHaveBeenCalled();
      expect(providerA.search).toHaveBeenCalledWith(
        { query: 'react' },
        CALL_OPTIONS,
      );
      expect(result.providerCalls).toBe(1);
      expect(db.fetches.map((row) => row.source)).toEqual(['provider-a']);
    });

    it('passes the public search client along', async () => {
      const needsClient = clientOnly();
      const { service } = buildHarness([needsClient]);

      const result = await service.search([{ query: 'react' }], { client });

      expect(result.jobs.map((job) => job.id)).toEqual(['c-1']);
    });
  });

  describe('merged copies', () => {
    it('reports the stored postings merged into each kept one', async () => {
      const providerA = new ProviderA(async () => [
        listing({ id: 'a-1', url: 'https://same.com/1', source: 'provider-a' }),
        listing({ id: 'a-2', url: 'https://a.com/2', source: 'provider-a' }),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'b-1', url: 'https://same.com/1', source: 'provider-b' }),
      ]);
      const { service, db } = buildHarness([providerA, providerB]);

      const result = await service.fetchPostings([{ query: 'react' }]);

      const idOf = (externalId: string) =>
        db.postings.find((row) => row.external_id === externalId)?.id;
      expect(result.postings.map((row) => row.external_id)).toEqual([
        'a-1',
        'a-2',
      ]);
      expect(result.copies).toEqual({ [idOf('a-1') as string]: [idOf('b-1')] });
    });
  });

  describe('public board providers', () => {
    /** A provider kept off the public board (a metered quota). */
    function dashboardOnly(source: string): StubProvider {
      return Object.assign(
        new StubProvider(source, async () => [
          listing({ id: `${source}-1`, source, url: `https://${source}.x/1` }),
        ]),
        { publicBoard: false },
      );
    }

    it('leaves providers with publicBoard false out of the public search', async () => {
      const providerA = new ProviderA(async () => [listing({ id: 'a-1' })]);
      const metered = dashboardOnly('metered');
      const { service } = buildHarness([providerA, metered]);

      const result = await service.search([{ query: 'react' }]);

      expect(providerA.search).toHaveBeenCalledTimes(1);
      expect(metered.search).not.toHaveBeenCalled();
      expect(result.jobs.map((job) => job.source)).toEqual(['provider-a']);
    });

    it('still searches them in dashboard fetches', async () => {
      const providerA = new ProviderA(async () => [listing({ id: 'a-1' })]);
      const metered = dashboardOnly('metered');
      const { service } = buildHarness([providerA, metered]);

      const result = await service.fetchPostings([{ query: 'react' }]);

      expect(metered.search).toHaveBeenCalledTimes(1);
      expect(result.postings.map((row) => row.source)).toEqual([
        'provider-a',
        'metered',
      ]);
    });

    it('lists only the public board sources for the public page', () => {
      const { service } = buildHarness([
        new ProviderB(async () => []),
        dashboardOnly('metered'),
        new ProviderA(async () => []),
      ]);

      expect(service.getPublicBoardSources()).toEqual([
        'provider-b',
        'provider-a',
      ]);
      expect(service.getRegisteredSources()).toEqual([
        'provider-b',
        'metered',
        'provider-a',
      ]);
    });

    it('reports no public board provider as not_configured', async () => {
      const metered = dashboardOnly('metered');
      const { service } = buildHarness([metered]);

      const result = await service.search([{ query: 'react' }]);

      expect(metered.search).not.toHaveBeenCalled();
      expect(result.failures).toEqual([
        { provider: 'none', query: '', reason: 'not_configured' },
      ]);
    });
  });

  describe('paging', () => {
    const USER = 'auth0|paging-user';
    const RUN = { budgetUserId: USER };
    const env = { ...process.env };

    afterEach(() => {
      process.env = { ...env };
      jest.restoreAllMocks();
    });

    /** The pages requested, as `<query> <page>`, in order. */
    function requested(provider: PagedProvider): string[] {
      return provider.searchPage.mock.calls.map(
        ([query, options]) => `${query.query} ${options.page}`,
      );
    }

    /** A provider whose every page has more, two fresh listings each. */
    const endless = (source = 'provider-a') =>
      new PagedProvider(
        async (query, page) => pageOf(query.query, page, { source }),
        source,
      );

    it("fetches page 1 of every task first, then further pages, in a user's run", async () => {
      const provider = endless();
      const { service } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'react' }, { query: 'vue' }], RUN);

      const calls = requested(provider);
      expect(calls.slice(0, 2)).toEqual(['react 1', 'vue 1']);
      expect(calls.slice(2).sort()).toEqual([
        'react 2',
        'react 3',
        'vue 2',
        'vue 3',
      ]);
      expect(provider.search).not.toHaveBeenCalled();
      expect(provider.searchPage).toHaveBeenCalledWith(
        { query: 'react' },
        { ...CALL_OPTIONS, page: 2 },
      );
    });

    it('passes the end user to every page', async () => {
      const provider = endless();
      const { service } = buildHarness([provider]);
      const client = { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (test)' };

      await service.fetchPostings([{ query: 'react' }], { ...RUN, client });

      expect(provider.searchPage).toHaveBeenCalledWith(
        { query: 'react' },
        { ...CALL_OPTIONS, client, page: 2 },
      );
    });

    it('reads one page without a budget user, and on the public board', async () => {
      const provider = endless();
      const { service } = buildHarness([provider]);

      const fetched = await service.fetchPostings([{ query: 'react' }]);
      const board = await service.search([{ query: 'vue' }]);

      expect(requested(provider)).toEqual(['react 1', 'vue 1']);
      expect(fetched.providerCalls).toBe(1);
      expect(board.total).toBe(2);
    });

    it(`reads at most JOBS_MAX_PAGES_PER_QUERY pages (default ${DEFAULT_MAX_PAGES_PER_QUERY}) and the provider maxPages`, async () => {
      const byDefault = endless();
      await buildHarness([byDefault]).service.fetchPostings(
        [{ query: 'react' }],
        RUN,
      );

      const providerCapped = Object.assign(endless(), {
        paging: { pageSize: 2, maxPages: 2 },
      });
      await buildHarness([providerCapped]).service.fetchPostings(
        [{ query: 'react' }],
        RUN,
      );

      process.env.JOBS_MAX_PAGES_PER_QUERY = '4';
      const raised = endless();
      await buildHarness([raised]).service.fetchPostings(
        [{ query: 'react' }],
        RUN,
      );

      expect(DEFAULT_MAX_PAGES_PER_QUERY).toBe(3);
      expect(byDefault.searchPage).toHaveBeenCalledTimes(3);
      expect(providerCapped.searchPage).toHaveBeenCalledTimes(2);
      expect(raised.searchPage).toHaveBeenCalledTimes(4);
    });

    it('stops after a page that has no more (a short page)', async () => {
      const provider = new PagedProvider(async (query, page) =>
        pageOf(query.query, page, {
          hasMore: !(query.query === 'react' ? page === 1 : page === 2),
        }),
      );
      const { service } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'react' }, { query: 'vue' }], RUN);

      expect(requested(provider).sort()).toEqual(['react 1', 'vue 1', 'vue 2']);
    });

    it('stops after a page with no posting within the max age, keeping that page', async () => {
      const provider = new PagedProvider(async (query, page) => {
        if (query.query === 'old') {
          return pageOf('old', page, { ageDays: 45 });
        }
        // One recent and one old posting: the page is still current.
        const mixed = pageOf('mixed', page);
        mixed.listings[1].postedDate = daysAgo(45);
        return mixed;
      });
      const { service, db } = buildHarness([provider]);

      const result = await service.fetchPostings(
        [{ query: 'old' }, { query: 'mixed' }],
        RUN,
      );

      expect(requested(provider).sort()).toEqual([
        'mixed 1',
        'mixed 2',
        'mixed 3',
        'old 1',
      ]);
      // Every listing fetched is stored and found, the old ones too.
      expect(result.postings.map((row) => row.external_id).sort()).toEqual([
        'mixed-1-1',
        'mixed-1-2',
        'mixed-2-1',
        'mixed-2-2',
        'mixed-3-1',
        'mixed-3-2',
        'old-1-1',
        'old-1-2',
      ]);
      expect(db.posting('provider-a', 'old-1-1')).toBeDefined();
    });

    it('keeps paging past a page the provider filtered empty, unless its raw dates are old', async () => {
      const provider = new PagedProvider(async (query, page) => {
        if (page > 1) {
          return pageOf(query.query, page, { hasMore: false });
        }
        // Every job of page 1 skipped by the provider (volunteer roles).
        return query.query === 'stale'
          ? { listings: [], hasMore: true, newestPostedAt: daysAgo(45) }
          : { listings: [], hasMore: true };
      });
      const { service } = buildHarness([provider]);

      await service.fetchPostings(
        [{ query: 'skipped' }, { query: 'stale' }],
        RUN,
      );

      expect(requested(provider).sort()).toEqual([
        'skipped 1',
        'skipped 2',
        'stale 1',
      ]);
    });

    it('judges a page by its raw newest date when the provider gives one', async () => {
      const provider = new PagedProvider(async (query, page) => ({
        ...pageOf(query.query, page, { ageDays: 45 }),
        newestPostedAt: daysAgo(2),
      }));
      const { service } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'react' }], RUN);

      expect(provider.searchPage).toHaveBeenCalledTimes(3);
    });

    it('stops when a page adds no listing an earlier page had not', async () => {
      // The provider ignores the page and answers page 1 every time.
      const provider = new PagedProvider(async (query) =>
        pageOf(query.query, 1),
      );
      const { service, db } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'react' }], RUN);

      expect(requested(provider)).toEqual(['react 1', 'react 2']);
      expect(db.fetches[0].posting_ids).toHaveLength(2);
    });

    it('stops once the paging share of the user budget is spent, keeping what was fetched', async () => {
      const provider = endless();
      const { service } = buildHarness([provider]);
      const share = PROVIDER_BUDGET_MAX_CALLS / 2;
      service.reserveProviderCalls(USER, { 'provider-a': share - 1 });

      const result = await service.fetchPostings([{ query: 'react' }], RUN);

      expect(requested(provider)).toEqual(['react 1', 'react 2']);
      expect(result.providerCalls).toBe(2);
      expect(result.failures).toEqual([]);
      expect(result.postings).toHaveLength(4);
      // The other half stays for the first pages of the next runs.
      expect(() =>
        service.reserveProviderCalls(USER, {
          'provider-a': PROVIDER_BUDGET_MAX_CALLS - share,
        }),
      ).not.toThrow();
    });

    it('reads the paging share from JOBS_PAGING_BUDGET_MAX_CALLS', async () => {
      process.env.JOBS_PAGING_BUDGET_MAX_CALLS = '0';
      const none = endless();
      await buildHarness([none]).service.fetchPostings(
        [{ query: 'react' }],
        RUN,
      );
      process.env.JOBS_PAGING_BUDGET_MAX_CALLS = '1';
      const one = endless();
      await buildHarness([one]).service.fetchPostings(
        [{ query: 'react' }],
        RUN,
      );

      expect(none.searchPage).toHaveBeenCalledTimes(1);
      expect(one.searchPage).toHaveBeenCalledTimes(2);
    });

    it('lets a 9 x 1 user run 3 cold runs back to back, the later ones with fewer pages', async () => {
      const provider = endless();
      const { service } = buildHarness([provider]);
      const queries = Array.from({ length: 9 }, (_, index) => `q${index}`);
      const searches = searchesPerLocation(queries, null, ['AR']);

      const callsPerRun: number[] = [];
      for (let run = 0; run < 3; run++) {
        const misses = await service.countProviderMissesBySource(
          queries,
          null,
          true,
          ['AR'],
        );
        expect(() => service.reserveProviderCalls(USER, misses)).not.toThrow();
        const { providerCalls, failures } = await service.fetchPostings(
          searches,
          { ...RUN, refresh: true },
        );
        expect(failures).toEqual([]);
        callsPerRun.push(providerCalls);
      }

      // 9 first pages + 18 more within half the budget; then first pages only.
      expect(callsPerRun).toEqual([27, 9, 9]);
    });

    it('reserves every page after the first from the budget', async () => {
      const provider = endless();
      const { service } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'react' }], RUN);

      // Pages 2 and 3 were reserved; page 1 is the run's own reservation.
      service.reserveProviderCalls(USER, {
        'provider-a': PROVIDER_BUDGET_MAX_CALLS - 2,
      });
      expect(() =>
        service.reserveProviderCalls(USER, { 'provider-a': 1 }),
      ).toThrow(ProviderBudgetExceededError);
    });

    it('gives back the reservation of a page the request queue refused, and does not count it', async () => {
      const refused = new PagedProvider(async (query, page) => {
        if (page === 2) {
          throw new JobProviderError('provider-a', 'timeout', 'not sent', {
            notSent: true,
          });
        }
        return pageOf(query.query, page);
      });
      const { service } = buildHarness([refused]);

      const result = await service.fetchPostings([{ query: 'react' }], RUN);

      expect(requested(refused)).toEqual(['react 1', 'react 2']);
      expect(result.providerCalls).toBe(1);
      expect(result.failures).toEqual([]);
      expect(() =>
        service.reserveProviderCalls(USER, {
          'provider-a': PROVIDER_BUDGET_MAX_CALLS,
        }),
      ).not.toThrow();
    });

    it('keeps the reservation of a page that was sent and failed', async () => {
      const failing = new PagedProvider(async (query, page) => {
        if (page === 2) {
          throw new JobProviderError('provider-a', 'http', 'HTTP 502');
        }
        return pageOf(query.query, page);
      });
      const { service, logger, db } = buildHarness([failing]);

      const result = await service.fetchPostings([{ query: 'react' }], RUN);

      expect(requested(failing)).toEqual(['react 1', 'react 2']);
      expect(result.providerCalls).toBe(2);
      expect(result.failures).toEqual([]);
      expect(result.postings).toHaveLength(2);
      expect(db.fetches).toHaveLength(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('page 2 failed'),
      );
      expect(() =>
        service.reserveProviderCalls(USER, {
          'provider-a': PROVIDER_BUDGET_MAX_CALLS,
        }),
      ).toThrow(ProviderBudgetExceededError);
    });

    it('stops once the task deadline has passed', async () => {
      const start = Date.now();
      let elapsed = 0;
      jest.spyOn(Date, 'now').mockImplementation(() => start + elapsed);
      const provider = new PagedProvider(async (query, page) => {
        if (page === 1) {
          elapsed += 1_000;
        }
        return pageOf(query.query, page);
      });
      const { service } = buildHarness([provider]);

      const result = await service.fetchPostings([{ query: 'react' }], {
        ...RUN,
        providerTimeoutMs: 1_000,
      });

      expect(requested(provider)).toEqual(['react 1']);
      expect(result.postings).toHaveLength(2);
      expect(result.failures).toEqual([]);
    });

    it("pages a provider once its own first pages are in, whatever the other providers' state", async () => {
      let releaseSlow!: () => void;
      const slowAnswer = new Promise<void>((resolve) => {
        releaseSlow = resolve;
      });
      const slow = new ProviderB(async () => {
        await slowAnswer;
        return [listing({ id: 'slow', source: 'provider-b' })];
      });
      let reachedPage3!: () => void;
      const page3 = new Promise<void>((resolve) => {
        reachedPage3 = resolve;
      });
      const paged = new PagedProvider(async (query, page) => {
        if (page === 3) {
          reachedPage3();
        }
        return pageOf(query.query, page);
      });
      const { service, db } = buildHarness([paged, slow]);

      const pending = service.fetchPostings([{ query: 'react' }], RUN);
      await page3;
      await flush();

      // Paged and logged while provider-b has not answered.
      expect(db.fetches.map((row) => row.source)).toEqual(['provider-a']);
      releaseSlow();
      const result = await pending;
      expect(result.postings).toHaveLength(7);
      expect(db.fetches.map((row) => row.source).sort()).toEqual([
        'provider-a',
        'provider-b',
      ]);
    });

    it('logs a provider without paging right after its fetch', async () => {
      let releasePage2!: () => void;
      const page2 = new Promise<void>((resolve) => {
        releasePage2 = resolve;
      });
      const paged = new PagedProvider(async (query, page) => {
        if (page === 2) {
          await page2;
        }
        return pageOf(query.query, page, { hasMore: page < 2 });
      });
      const single = new ProviderB(async () => [
        listing({ id: 'b', source: 'provider-b' }),
      ]);
      const { service, db } = buildHarness([paged, single]);

      const pending = service.fetchPostings([{ query: 'react' }], RUN);
      await flush();

      expect(db.fetches.map((row) => row.source)).toEqual(['provider-b']);
      releasePage2();
      await pending;
      expect(db.fetches.map((row) => row.source).sort()).toEqual([
        'provider-a',
        'provider-b',
      ]);
    });

    it('logs every page under one query-log entry, in order, and serves them from it', async () => {
      const provider = new PagedProvider(async (query, page) =>
        pageOf(query.query, page, { hasMore: page < 2 }),
      );
      const { service, db } = buildHarness([provider]);

      const first = await service.fetchPostings([{ query: 'react' }], RUN);

      expect(db.fetches).toHaveLength(1);
      const ids = db.fetches[0].posting_ids.map(
        (id) => db.postings.find((row) => row.id === id)?.external_id,
      );
      expect(ids).toEqual(['react-1-1', 'react-1-2', 'react-2-1', 'react-2-2']);
      expect(first.postings.map((row) => row.external_id)).toEqual(ids);

      provider.searchPage.mockClear();
      const again = await service.fetchPostings([{ query: 'react' }], RUN);

      expect(provider.searchPage).not.toHaveBeenCalled();
      expect(again.providerCalls).toBe(0);
      expect(again.postings.map((row) => row.external_id)).toEqual(ids);
    });

    it('keeps a posting repeated on a later page once', async () => {
      const provider = new PagedProvider(async (query, page) => {
        const result = pageOf(query.query, page, { hasMore: page < 2 });
        if (page === 2) {
          result.listings[0] = pageOf(query.query, 1).listings[1];
        }
        return result;
      });
      const { service, db } = buildHarness([provider]);

      await service.fetchPostings([{ query: 'react' }], RUN);

      expect(db.fetches[0].posting_ids).toHaveLength(3);
      expect(new Set(db.fetches[0].posting_ids).size).toBe(3);
    });

    it('counts every page request; the estimate counts page 1 of each miss only', async () => {
      const provider = endless();
      const { service } = buildHarness([provider]);

      const estimate = await service.countProviderMisses(['react', 'vue']);
      const { providerCalls } = await service.fetchPostings(
        [{ query: 'react' }, { query: 'vue' }],
        RUN,
      );

      expect(estimate).toBe(2);
      expect(providerCalls).toBe(6);
    });

    it('makes one request for a provider with paging but no searchPage', async () => {
      const provider = Object.assign(
        new ProviderA(async () => [listing({ id: 'a' })]),
        { paging: { pageSize: 1, maxPages: 5 } },
      );
      const { service } = buildHarness([provider]);

      const { providerCalls } = await service.fetchPostings(
        [{ query: 'react' }],
        RUN,
      );

      expect(provider.search).toHaveBeenCalledTimes(1);
      expect(providerCalls).toBe(1);
    });

    describe("the public board's single page", () => {
      const BOARD = { waitMs: 3000, maxIds: 2000 };
      const ARGENTINA = searchesPerLocation(['react'], null, ['AR']);
      const PARTIAL = `country=AR${PARTIAL_FILTER_KEY_SUFFIX}`;

      it('is logged apart, so a run with the same words and Location pages further', async () => {
        const provider = endless();
        const { service, db } = buildHarness([provider]);

        await service.gather(ARGENTINA, BOARD);

        expect(requested(provider)).toEqual(['react 1']);
        expect(db.fetches.map((row) => row.filter_key)).toEqual([PARTIAL]);

        provider.searchPage.mockClear();
        const run = await service.fetchPostings(ARGENTINA, RUN);

        expect(requested(provider)).toEqual(['react 1', 'react 2', 'react 3']);
        expect(run.providerCalls).toBe(3);
        expect(run.postings).toHaveLength(6);
        expect(db.fetches.map((row) => row.filter_key).sort()).toEqual([
          'country=AR',
          PARTIAL,
        ]);
      });

      it('answers the later board searches, gather and the legacy search, with no call', async () => {
        const provider = endless();
        const { service } = buildHarness([provider]);
        const first = await service.gather(ARGENTINA, BOARD);
        provider.searchPage.mockClear();

        const again = await service.gather(ARGENTINA, BOARD);
        const legacy = await service.search(ARGENTINA);

        expect(provider.searchPage).not.toHaveBeenCalled();
        expect(again.ids).toEqual(first.ids);
        expect(legacy.total).toBe(2);
      });

      it("is not written when a run's full entry answers the board, which reuses it", async () => {
        const provider = endless();
        const { service, db } = buildHarness([provider]);
        const run = await service.fetchPostings(ARGENTINA, RUN);
        provider.searchPage.mockClear();

        const board = await service.gather(ARGENTINA, BOARD);

        expect(provider.searchPage).not.toHaveBeenCalled();
        expect(board.ids).toEqual(run.postings.map((row) => row.id));
        expect(db.fetches.map((row) => row.filter_key)).toEqual(['country=AR']);
      });

      it('is the full entry of a provider that never pages, which a run takes', async () => {
        const capped = Object.assign(endless(), {
          paging: { pageSize: 2, maxPages: 1 },
        });
        const unpaged = new ProviderB(async () => [
          listing({ id: 'b', source: 'provider-b' }),
        ]);
        const { service, db } = buildHarness([capped, unpaged]);

        await service.gather(ARGENTINA, BOARD);

        expect(db.fetches.map((row) => row.filter_key)).toEqual([
          'country=AR',
          'country=AR',
        ]);
        capped.searchPage.mockClear();
        unpaged.search.mockClear();
        const run = await service.fetchPostings(ARGENTINA, RUN);

        expect(run.providerCalls).toBe(0);
        expect(capped.searchPage).not.toHaveBeenCalled();
        expect(unpaged.search).not.toHaveBeenCalled();
      });

      it('is logged under the full key when JOBS_MAX_PAGES_PER_QUERY allows one page', async () => {
        process.env.JOBS_MAX_PAGES_PER_QUERY = '1';
        const provider = endless();
        const { service, db } = buildHarness([provider]);

        await service.gather(ARGENTINA, BOARD);

        expect(db.fetches.map((row) => row.filter_key)).toEqual(['country=AR']);
      });

      it("is a miss in the run estimate, until a run's full entry is logged", async () => {
        const provider = endless();
        const { service } = buildHarness([provider]);
        const estimate = () =>
          service.countProviderMisses(['react'], null, false, ['AR']);

        await service.gather(ARGENTINA, BOARD);
        await expect(estimate()).resolves.toBe(1);

        await service.fetchPostings(ARGENTINA, RUN);
        await expect(estimate()).resolves.toBe(0);
      });
    });

    describe('a run whose paging stops early', () => {
      const ARGENTINA = searchesPerLocation(['react'], null, ['AR']);
      const FULL = 'country=AR';
      const PARTIAL = `${FULL}${PARTIAL_FILTER_KEY_SUFFIX}`;
      /** Another user's run with the same words, and a budget of its own. */
      const OTHER_RUN = { budgetUserId: 'auth0|other-paging-user' };

      it('logs under the partial key once the paging share of its budget is spent, and a later run pages again', async () => {
        const provider = endless();
        const { service, db } = buildHarness([provider]);
        service.reserveProviderCalls(USER, {
          'provider-a': PROVIDER_BUDGET_MAX_CALLS / 2 - 1,
        });

        await service.fetchPostings(ARGENTINA, RUN);

        expect(requested(provider)).toEqual(['react 1', 'react 2']);
        expect(db.fetches.map((row) => row.filter_key)).toEqual([PARTIAL]);

        provider.searchPage.mockClear();
        const later = await service.fetchPostings(ARGENTINA, OTHER_RUN);

        expect(requested(provider)).toEqual(['react 1', 'react 2', 'react 3']);
        expect(later.postings).toHaveLength(6);
        expect(db.fetches.map((row) => row.filter_key).sort()).toEqual([
          FULL,
          PARTIAL,
        ]);
      });

      it('is taken with no call by a repeat run of the user whose paging share is spent, which would stop at page 1 anyway', async () => {
        const provider = endless();
        const { service, db } = buildHarness([provider]);
        service.reserveProviderCalls(USER, {
          'provider-a': PROVIDER_BUDGET_MAX_CALLS / 2 - 1,
        });
        const first = await service.fetchPostings(ARGENTINA, RUN);
        expect(db.fetches.map((row) => row.filter_key)).toEqual([PARTIAL]);

        provider.searchPage.mockClear();
        const again = await service.fetchPostings(ARGENTINA, RUN);

        expect(provider.searchPage).not.toHaveBeenCalled();
        expect(again.providerCalls).toBe(0);
        expect(again.postings.map((row) => row.id)).toEqual(
          first.postings.map((row) => row.id),
        );
        // Only read: the rest of the budget is still there.
        expect(() =>
          service.reserveProviderCalls(USER, {
            'provider-a': PROVIDER_BUDGET_MAX_CALLS / 2,
          }),
        ).not.toThrow();
      });

      it('is taken with no call by a repeat run when JOBS_PAGING_BUDGET_MAX_CALLS is 0', async () => {
        process.env.JOBS_PAGING_BUDGET_MAX_CALLS = '0';
        const provider = endless();
        const { service, db } = buildHarness([provider]);
        await service.fetchPostings(ARGENTINA, RUN);
        expect(requested(provider)).toEqual(['react 1']);
        expect(db.fetches.map((row) => row.filter_key)).toEqual([PARTIAL]);

        provider.searchPage.mockClear();
        const again = await service.fetchPostings(ARGENTINA, RUN);
        const other = await service.fetchPostings(ARGENTINA, OTHER_RUN);

        expect(provider.searchPage).not.toHaveBeenCalled();
        expect(again.providerCalls).toBe(0);
        expect(again.postings).toHaveLength(2);
        expect(other.providerCalls).toBe(0);
      });

      it('is not taken by a run of a user with one page of the share left, which pages past it', async () => {
        const provider = endless();
        const { service, db } = buildHarness([provider]);
        await service.gather(ARGENTINA, { waitMs: 3000, maxIds: 2000 });
        expect(db.fetches.map((row) => row.filter_key)).toEqual([PARTIAL]);
        service.reserveProviderCalls(USER, {
          'provider-a': PROVIDER_BUDGET_MAX_CALLS / 2 - 1,
        });

        provider.searchPage.mockClear();
        const run = await service.fetchPostings(ARGENTINA, RUN);

        expect(requested(provider)).toEqual(['react 1', 'react 2']);
        expect(run.providerCalls).toBe(2);
        expect(run.postings).toHaveLength(4);
      });

      it('logs under the partial key once its deadline passed, and a later run pages again', async () => {
        const start = Date.now();
        let elapsed = 0;
        jest.spyOn(Date, 'now').mockImplementation(() => start + elapsed);
        const provider = new PagedProvider(async (query, page) => {
          if (page === 1) {
            elapsed += 1_000;
          }
          return pageOf(query.query, page);
        });
        const { service, db } = buildHarness([provider]);

        await service.fetchPostings(ARGENTINA, {
          ...RUN,
          providerTimeoutMs: 1_000,
        });

        expect(requested(provider)).toEqual(['react 1']);
        expect(db.fetches.map((row) => row.filter_key)).toEqual([PARTIAL]);

        provider.searchPage.mockClear();
        await service.fetchPostings(ARGENTINA, OTHER_RUN);

        expect(requested(provider)).toEqual(['react 1', 'react 2', 'react 3']);
        expect(db.fetches.map((row) => row.filter_key).sort()).toEqual([
          FULL,
          PARTIAL,
        ]);
      });

      it('is taken with no call by a later run when the provider is metered, so a search its deadline cut short is not bought again', async () => {
        const start = Date.now();
        let elapsed = 0;
        jest.spyOn(Date, 'now').mockImplementation(() => start + elapsed);
        const provider = Object.assign(
          new PagedProvider(async (query, page) => {
            if (page === 1) {
              elapsed += 1_000;
            }
            return pageOf(query.query, page);
          }),
          { metered: true },
        );
        const { service, db } = buildHarness([provider]);
        const first = await service.fetchPostings(ARGENTINA, {
          ...RUN,
          providerTimeoutMs: 1_000,
        });
        expect(db.fetches.map((row) => row.filter_key)).toEqual([PARTIAL]);

        provider.searchPage.mockClear();
        const later = await service.fetchPostings(ARGENTINA, OTHER_RUN);

        expect(provider.searchPage).not.toHaveBeenCalled();
        expect(later.providerCalls).toBe(0);
        expect(later.postings.map((row) => row.id)).toEqual(
          first.postings.map((row) => row.id),
        );
      });

      it('logs under the partial key after a page that failed or was not sent, and a later run pages again', async () => {
        let failures = 2;
        const provider = new PagedProvider(async (query, page) => {
          if (page === 2 && failures > 0) {
            failures -= 1;
            throw failures === 1
              ? new JobProviderError('provider-a', 'http', 'HTTP 502')
              : new JobProviderError('provider-a', 'timeout', 'not sent', {
                  notSent: true,
                });
          }
          return pageOf(query.query, page);
        });
        const { service, db } = buildHarness([provider]);

        await service.fetchPostings(ARGENTINA, RUN);
        expect(db.fetches.map((row) => row.filter_key)).toEqual([PARTIAL]);

        // A run the request queue refused page 2 of.
        await service.fetchPostings(ARGENTINA, { ...RUN, refresh: true });
        expect(db.fetches.map((row) => row.filter_key)).toEqual([PARTIAL]);

        provider.searchPage.mockClear();
        await service.fetchPostings(ARGENTINA, OTHER_RUN);

        expect(requested(provider)).toEqual(['react 1', 'react 2', 'react 3']);
        expect(db.fetches.map((row) => row.filter_key).sort()).toEqual([
          FULL,
          PARTIAL,
        ]);
      });

      it('logs under the full key a run that reached its natural end, which a later run takes', async () => {
        const provider = new PagedProvider(async (query, page) => {
          if (query.query === 'short') {
            // The provider says no more pages follow after page 2.
            return pageOf('short', page, { hasMore: page < 2 });
          }
          if (query.query === 'same') {
            // The provider ignores the page: page 2 adds nothing new.
            return pageOf('same', 1);
          }
          if (query.query === 'old') {
            return pageOf('old', page, { ageDays: 45 });
          }
          // Read up to the max pages.
          return pageOf(query.query, page);
        });
        const { service, db } = buildHarness([provider]);
        const searches = searchesPerLocation(
          ['react', 'short', 'same', 'old'],
          null,
          ['AR'],
        );

        await service.fetchPostings(searches, RUN);

        expect(db.fetches.map((row) => row.filter_key)).toEqual([
          FULL,
          FULL,
          FULL,
          FULL,
        ]);

        provider.searchPage.mockClear();
        const later = await service.fetchPostings(searches, OTHER_RUN);

        expect(provider.searchPage).not.toHaveBeenCalled();
        expect(later.providerCalls).toBe(0);
      });
    });
  });

  describe('result order', () => {
    const RUN = { budgetUserId: 'auth0|order-user' };

    /** Two providers, two pages of two listings per query. */
    function twoProviders() {
      const pageImpl =
        (source: string) => async (query: SearchQuery, page: number) =>
          pageOf(query.query, page, { hasMore: page < 2, source });
      return buildHarness([
        new PagedProvider(pageImpl('provider-a'), 'provider-a'),
        new PagedProvider(pageImpl('provider-b'), 'provider-b'),
      ]);
    }

    /** `<source>:<external id>` of each posting, in order. */
    const order = (postings: JobPosting[]) =>
      postings.map((row) => `${row.source.slice(-1)}:${row.external_id}`);

    it('interleaves the first pages of every query and provider, then the second pages', async () => {
      const { service } = twoProviders();

      const { postings } = await service.fetchPostings(
        [{ query: 'react' }, { query: 'vue' }],
        RUN,
      );

      expect(order(postings)).toEqual([
        'a:react-1-1',
        'a:vue-1-1',
        'b:react-1-1',
        'b:vue-1-1',
        'a:react-1-2',
        'a:vue-1-2',
        'b:react-1-2',
        'b:vue-1-2',
        'a:react-2-1',
        'a:vue-2-1',
        'b:react-2-1',
        'b:vue-2-1',
        'a:react-2-2',
        'a:vue-2-2',
        'b:react-2-2',
        'b:vue-2-2',
      ]);
    });

    it('puts every query and provider in the top ranks and the bottom ones', async () => {
      const { service } = twoProviders();

      const { postings } = await service.fetchPostings(
        [{ query: 'react' }, { query: 'vue' }],
        RUN,
      );

      // The free match takes the top ranks; feed trimming drops the bottom.
      for (const slice of [postings.slice(0, 4), postings.slice(-4)]) {
        expect(new Set(slice.map((row) => row.source))).toEqual(
          new Set(['provider-a', 'provider-b']),
        );
        expect(
          new Set(slice.map((row) => row.external_id.split('-')[0])),
        ).toEqual(new Set(['react', 'vue']));
      }
    });

    it('serves a logged search in the same order', async () => {
      const { service } = twoProviders();
      const queries = [{ query: 'react' }, { query: 'vue' }];

      const first = await service.fetchPostings(queries, RUN);
      const again = await service.fetchPostings(queries, RUN);

      expect(again.providerCalls).toBe(0);
      expect(order(again.postings)).toEqual(order(first.postings));
    });

    it("keeps the first provider's copy from its page 2 over a later provider's copy on page 1, at the page 1 rank", async () => {
      // Provider B's page 1 starts with a copy of provider A's react-2-1.
      const pageImpl =
        (source: string) => async (query: SearchQuery, page: number) => {
          const result = pageOf(query.query, page, {
            hasMore: page < 2,
            source,
          });
          if (source === 'provider-b' && page === 1) {
            result.listings[0] = {
              ...pageOf(query.query, 2).listings[0],
              id: `copy-of-${query.query}-2-1`,
              source,
            };
          }
          return result;
        };
      const { service } = buildHarness([
        new PagedProvider(pageImpl('provider-a'), 'provider-a'),
        new PagedProvider(pageImpl('provider-b'), 'provider-b'),
      ]);

      const { postings, copies } = await service.fetchPostings(
        [{ query: 'react' }],
        RUN,
      );

      expect(order(postings)).toEqual([
        'a:react-1-1',
        'a:react-2-1',
        'a:react-1-2',
        'b:react-1-2',
        'b:react-2-1',
        'a:react-2-2',
        'b:react-2-2',
      ]);
      expect(Object.values(copies)).toHaveLength(1);
    });
  });

  describe('max posting age', () => {
    const env = { ...process.env };
    /** A user's run: only a run pages. */
    const RUN = { budgetUserId: 'auth0|age-user' };

    afterEach(() => {
      process.env = { ...env };
    });

    const jobs = [
      listing({ id: 'old', url: 'https://x.com/old', postedDate: daysAgo(31) }),
      listing({
        id: 'recent',
        url: 'https://x.com/recent',
        postedDate: daysAgo(29),
      }),
      listing({
        id: 'undated',
        url: 'https://x.com/undated',
        postedDate: new Date('not a date'),
      }),
    ];

    it(`stores listings of every age, past JOBS_MAX_POSTING_AGE_DAYS (default ${DEFAULT_MAX_POSTING_AGE_DAYS}) too, and undated ones`, async () => {
      const provider = new ProviderA(async () => jobs);
      const { service, logger, db } = buildHarness([provider]);

      const result = await service.fetchPostings([{ query: 'react' }]);

      expect(DEFAULT_MAX_POSTING_AGE_DAYS).toBe(30);
      expect(result.postings.map((row) => row.external_id).sort()).toEqual([
        'old',
        'recent',
        'undated',
      ]);
      expect(db.posting('provider-a', 'old')).toBeDefined();
      expect(logger.debug).not.toHaveBeenCalledWith(
        expect.stringContaining('older than'),
      );
    });

    it('keeps them on the public board too', async () => {
      const { service } = buildHarness([new ProviderA(async () => jobs)]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.jobs.map((job) => job.id).sort()).toEqual([
        'old',
        'recent',
        'undated',
      ]);
    });

    it('reads the age that ends the paging from the environment', async () => {
      const tenDaysOld = () =>
        new PagedProvider(async (query, page) =>
          pageOf(query.query, page, { ageDays: 10 }),
        );
      process.env.JOBS_MAX_POSTING_AGE_DAYS = '7';
      const strict = tenDaysOld();
      const fromStrict = await buildHarness([strict]).service.fetchPostings(
        [{ query: 'react' }],
        RUN,
      );
      process.env.JOBS_MAX_POSTING_AGE_DAYS = 'soon';
      const fallback = tenDaysOld();
      await buildHarness([fallback]).service.fetchPostings(
        [{ query: 'react' }],
        RUN,
      );

      // Within 7 days nothing of page 1 is recent: no page 2, page 1 kept.
      expect(strict.searchPage).toHaveBeenCalledTimes(1);
      expect(fromStrict.postings).toHaveLength(2);
      // An invalid value is the default 30 days: every page is recent.
      expect(fallback.searchPage).toHaveBeenCalledTimes(
        DEFAULT_MAX_PAGES_PER_QUERY,
      );
    });
  });

  describe('getRegisteredSources', () => {
    it('lists the registered provider sources in order', () => {
      const { service } = buildHarness([
        new ProviderB(async () => []),
        new ProviderA(async () => []),
      ]);

      expect(service.getRegisteredSources()).toEqual([
        'provider-b',
        'provider-a',
      ]);
    });
  });
});

describe('JobSearchService.gather (the public board search)', () => {
  const client = { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (test)' };
  const WAIT = { waitMs: 3000, maxIds: 2000 };
  const SHORT_WAIT = { waitMs: 20, maxIds: 2000 };

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  /** A provider whose every search waits until the test answers it. */
  function slowProvider(source: string) {
    const calls: Array<ReturnType<typeof deferred<JobListing[]>>> = [];
    const provider = new StubProvider(source, () => {
      const call = deferred<JobListing[]>();
      calls.push(call);
      return call.promise;
    });
    return { provider, calls };
  }

  const jobOf = (source: string, id: string): JobListing =>
    listing({
      id,
      source,
      title: `Engineer ${source} ${id}`,
      url: `https://${source}.example/${id}`,
    });

  /** The external ids of gathered posting ids. */
  const named = (db: FakePostingsDb, ids: string[]) =>
    ids.map((id) => db.postings.find((row) => row.id === id)?.external_id);

  it('answers at the wait with what settled and the rest pending; a later request reads the slow site from the query log, with no second call', async () => {
    const fast = new ProviderA(async () => [jobOf('provider-a', 'a-1')]);
    const slow = slowProvider('provider-b');
    const { service, db } = buildHarness([fast, slow.provider]);

    const first = await service.gather([{ query: 'react' }], SHORT_WAIT);

    expect(named(db, first.ids)).toEqual(['a-1']);
    expect(first).toMatchObject({
      pending: true,
      degraded: false,
      unavailable: false,
    });

    // The slow call goes on after the answer, and logs its success.
    slow.calls[0].resolve([jobOf('provider-b', 'b-1')]);
    await flush();
    expect(db.fetches.map((row) => row.source).sort()).toEqual([
      'provider-a',
      'provider-b',
    ]);

    const second = await service.gather([{ query: 'react' }], SHORT_WAIT);

    expect(named(db, second.ids)).toEqual(['a-1', 'b-1']);
    expect(second.pending).toBe(false);
    expect(fast.search).toHaveBeenCalledTimes(1);
    expect(slow.provider.search).toHaveBeenCalledTimes(1);
  });

  it('shows a loose source only the jobs whose title has a search word', async () => {
    const provider = Object.assign(
      new ProviderA(async () => [
        { ...jobOf('provider-a', 'a-1'), title: 'Junior Frontend Developer' },
        {
          ...jobOf('provider-a', 'a-2'),
          title: 'Remote Public Accountant for an Accounting Firm',
        },
      ]),
      { looseSearch: true },
    );
    const { service, db } = buildHarness([provider]);

    const result = await service.gather([{ query: 'frontend junior' }], WAIT);

    expect(named(db, result.ids)).toEqual(['a-1']);
  });

  it('gives the stored postings merged into each id it returns, within maxIds', async () => {
    // a-2 and b-1 are one job on two sites: the same link and title.
    const twin = { url: 'https://same.example/2', title: 'Platform Engineer' };
    const providerA = new ProviderA(async () => [
      jobOf('provider-a', 'a-1'),
      { ...jobOf('provider-a', 'a-2'), ...twin },
    ]);
    const providerB = new ProviderB(async () => [
      { ...jobOf('provider-b', 'b-1'), ...twin },
    ]);
    const { service, db } = buildHarness([providerA, providerB]);
    const idOf = (externalId: string) =>
      db.postings.find((row) => row.external_id === externalId)?.id as string;

    const all = await service.gather([{ query: 'react' }], WAIT);

    expect(named(db, all.ids)).toEqual(['a-1', 'a-2']);
    expect(all.copies).toEqual({ [idOf('a-2')]: [idOf('b-1')] });

    const first = await service.gather([{ query: 'react' }], {
      ...WAIT,
      maxIds: 1,
    });

    expect(named(db, first.ids)).toEqual(['a-1']);
    expect(first.copies).toEqual({});
  });

  it('puts the quick query-log hit of a site in the first answer while its slow task is pending', async () => {
    const slow = slowProvider('provider-a');
    const { service, db } = buildHarness([slow.provider]);
    const logged = service.fetchPostings([{ query: 'react' }]);
    await flush();
    slow.calls[0].resolve([jobOf('provider-a', 'logged-1')]);
    await logged;

    const answer = await service.gather(
      [{ query: 'react' }, { query: 'vue' }],
      SHORT_WAIT,
    );

    expect(named(db, answer.ids)).toEqual(['logged-1']);
    expect(answer.pending).toBe(true);
    expect(slow.provider.search).toHaveBeenCalledTimes(2);
    slow.calls[1].resolve([]);
  });

  it('joins a running provider call instead of starting another (single flight)', async () => {
    const slow = slowProvider('provider-b');
    const { service, db } = buildHarness([slow.provider]);

    const [one, two] = await Promise.all([
      service.gather([{ query: 'React' }], SHORT_WAIT),
      service.gather([{ query: ' react ' }], SHORT_WAIT),
    ]);

    expect([one.pending, two.pending]).toEqual([true, true]);
    expect(slow.provider.search).toHaveBeenCalledTimes(1);
    slow.calls[0].resolve([jobOf('provider-b', 'b-1')]);
    await flush();
    const three = await service.gather([{ query: 'react' }], SHORT_WAIT);
    expect(named(db, three.ids)).toEqual(['b-1']);
    expect(three.pending).toBe(false);
    expect(slow.provider.search).toHaveBeenCalledTimes(1);
  });

  describe('a call that was not logged', () => {
    const START = new Date('2026-10-16T12:00:00.000Z').getTime();

    beforeEach(() => {
      jest.useFakeTimers({
        now: START,
        doNotFake: ['nextTick', 'setImmediate'],
      });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('is reused for 90 s after a failure, then called again', async () => {
      const open = new ProviderA(async () => [jobOf('provider-a', 'a-1')]);
      const failing = new ProviderB(async () => {
        throw new JobProviderError('provider-b', 'http', 'HTTP 500');
      });
      const { service } = buildHarness([open, failing]);

      const first = await service.gather([{ query: 'react' }], WAIT);
      expect(first).toMatchObject({
        pending: false,
        degraded: true,
        unavailable: false,
      });

      jest.setSystemTime(START + 89_999);
      const reused = await service.gather([{ query: 'react' }], WAIT);
      expect(reused.degraded).toBe(true);
      expect(failing.search).toHaveBeenCalledTimes(1);

      jest.setSystemTime(START + 90_000);
      await service.gather([{ query: 'react' }], WAIT);
      expect(failing.search).toHaveBeenCalledTimes(2);
    });

    it('is reused for 90 s after an incomplete answer, its jobs kept, then called again', async () => {
      const partial = new PagedProvider(
        async () => ({
          listings: [jobOf('provider-c', 'c-1')],
          hasMore: false,
          incomplete: true,
        }),
        'provider-c',
      );
      const { service, db } = buildHarness([partial]);

      const first = await service.gather([{ query: 'react' }], WAIT);
      expect(named(db, first.ids)).toEqual(['c-1']);
      expect(db.fetches).toEqual([]);

      jest.setSystemTime(START + 89_999);
      const reused = await service.gather([{ query: 'react' }], WAIT);
      expect(named(db, reused.ids)).toEqual(['c-1']);
      expect(partial.searchPage).toHaveBeenCalledTimes(1);

      jest.setSystemTime(START + 90_000);
      await service.gather([{ query: 'react' }], WAIT);
      expect(partial.searchPage).toHaveBeenCalledTimes(2);
    });

    const failingSite = () =>
      new ProviderA(async () => {
        throw new JobProviderError('provider-a', 'http', 'HTTP 500');
      });
    const words = (from: number, to: number): SearchQuery[] =>
      Array.from({ length: to - from }, (_, n) => ({
        query: `word ${from + n}`,
      }));

    it('touches only the expired kept calls, however many are kept', async () => {
      const failing = failingSite();
      const { service } = buildHarness([failing]);
      const state = service as unknown as {
        flights: Map<string, { settledAt?: number }>;
        maxKeptFlights: number;
      };
      // Above the bound, to keep 10,000 calls.
      state.maxKeptFlights = 10_000;
      await service.gather(words(0, 3), WAIT);
      jest.setSystemTime(START + 10_000);
      await service.gather(words(3, 10_000), WAIT);
      expect(state.flights.size).toBe(10_000);
      let reads = 0;
      for (const flight of state.flights.values()) {
        const settledAt = flight.settledAt;
        Object.defineProperty(flight, 'settledAt', {
          get: () => {
            reads += 1;
            return settledAt;
          },
          configurable: true,
        });
      }

      jest.setSystemTime(START + GATHER_UNLOGGED_REUSE_MS);
      await service.gather([{ query: 'another word' }], WAIT);

      // The 3 expired, then the first still in its window, which stops it.
      expect(reads).toBe(4);
      expect(state.flights.size).toBe(10_000 - 3 + 1);
      expect(failing.search).toHaveBeenCalledTimes(10_001);
    });

    it(`keeps at most ${GATHER_UNLOGGED_MAX_KEPT} calls, dropping the oldest, which are then called again`, async () => {
      const failing = failingSite();
      const { service } = buildHarness([failing]);
      const callsOf = (word: string) =>
        failing.search.mock.calls.filter(([query]) => query.query === word)
          .length;
      for (const word of ['old 0', 'old 1', 'old 2']) {
        await service.gather([{ query: word }], WAIT);
      }
      await service.gather(words(0, GATHER_UNLOGGED_MAX_KEPT - 1), WAIT);

      await service.gather([{ query: 'old 2' }], WAIT);
      expect(callsOf('old 2')).toBe(1);
      await service.gather([{ query: 'old 0' }, { query: 'old 1' }], WAIT);
      expect([callsOf('old 0'), callsOf('old 1')]).toEqual([2, 2]);
    });
  });

  it('logs a call its request queue refused (its turn would pass the deadline) at debug, and a real failure at warn', async () => {
    const refused = new ProviderA(async () => {
      throw new JobProviderError(
        'provider-a',
        'timeout',
        "provider-a request not sent: its turn would come 31000ms from now, after the caller's deadline",
        { notSent: true },
      );
    });
    const failing = new ProviderB(async () => {
      throw new JobProviderError('provider-b', 'http', 'HTTP 500');
    });
    const { service, logger } = buildHarness([refused, failing]);
    const lines = (log: jest.Mock) =>
      log.mock.calls.map(([line]) => String(line));

    const answer = await service.gather([{ query: 'react' }], WAIT);

    expect(answer).toMatchObject({ pending: false, degraded: true });
    expect(
      lines(logger.warn).filter((line) => line.includes('provider-a')),
    ).toEqual([]);
    expect(
      lines(logger.debug).filter((line) => line.includes('provider-a')),
    ).not.toEqual([]);
    expect(
      lines(logger.warn).filter((line) => line.includes('provider-b')),
    ).not.toEqual([]);
  });

  it('logs a call that fails after the answer left, and leaves nothing unhandled', async () => {
    const slow = slowProvider('provider-b');
    const { service, logger } = buildHarness([slow.provider]);
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const answer = await service.gather([{ query: 'react' }], SHORT_WAIT);
      expect(answer.pending).toBe(true);

      slow.calls[0].reject(
        new JobProviderError('provider-b', 'http', 'HTTP 502'),
      );
      await flush();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(unhandled).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('provider-b'),
      );
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  describe('a provider that needs the end user, asked without one', () => {
    function needsClient(): StubProvider {
      return Object.assign(
        new StubProvider('needs-client', async () => [
          jobOf('needs-client', 'n-1'),
        ]),
        { requiresClient: true },
      );
    }

    const logReads = (db: FakePostingsDb, source: string) =>
      db.providerQueryFetch.findUnique.mock.calls.filter(
        ([args]) => args.where.source_query_key_filter_key.source === source,
      ).length;

    it('reads its query log only: on a miss no provider call, no log write, and it counts as skipped', async () => {
      const provider = needsClient();
      const { service, db } = buildHarness([provider]);

      const miss = await service.gather([{ query: 'react' }], WAIT);

      expect(miss).toEqual({
        ids: [],
        copies: {},
        pending: false,
        degraded: false,
        unavailable: false,
      });
      expect(provider.search).not.toHaveBeenCalled();
      expect(logReads(db, 'needs-client')).toBe(1);
      expect(db.providerQueryFetch.upsert).not.toHaveBeenCalled();
    });

    it('shows what a request with the end user logged, in polls without one', async () => {
      const provider = needsClient();
      const { service, db } = buildHarness([provider]);

      const withClient = await service.gather([{ query: 'react' }], {
        ...WAIT,
        client,
      });
      expect(provider.search).toHaveBeenCalledWith(
        { query: 'react' },
        { ...CALL_OPTIONS, client },
      );
      const poll = await service.gather([{ query: 'react' }], WAIT);

      expect(named(db, withClient.ids)).toEqual(['n-1']);
      expect(named(db, poll.ids)).toEqual(['n-1']);
      expect(provider.search).toHaveBeenCalledTimes(1);
    });

    it('still asks canSearch for the country (Careerjet needs a Location)', async () => {
      const careerjetLike = Object.assign(needsClient(), {
        canSearch: (query: SearchQuery, context: { hasClient: boolean }) =>
          context.hasClient && query.filters?.country === 'AR',
      });
      const { service, db } = buildHarness([careerjetLike]);

      await service.gather([{ query: 'react' }], WAIT);
      expect(logReads(db, 'needs-client')).toBe(0);

      await service.gather(
        [{ query: 'react', filters: { country: 'AR' } }],
        WAIT,
      );
      expect(logReads(db, 'needs-client')).toBe(1);
      expect(careerjetLike.search).not.toHaveBeenCalled();
    });
  });

  describe('the search state', () => {
    const failing = (source: string, kind: 'http' | 'not_configured') =>
      new StubProvider(source, async () => {
        throw new JobProviderError(source, kind, 'down');
      });

    it('is unavailable (and degraded) when every task failed and none succeeded', async () => {
      const { service } = buildHarness([
        failing('provider-a', 'http'),
        failing('provider-b', 'http'),
      ]);

      await expect(service.gather([{ query: 'react' }], WAIT)).resolves.toEqual(
        {
          ids: [],
          copies: {},
          pending: false,
          degraded: true,
          unavailable: true,
        },
      );
    });

    it('is degraded, not unavailable, when another task succeeded', async () => {
      const { service } = buildHarness([
        failing('provider-a', 'http'),
        new ProviderB(async () => [jobOf('provider-b', 'b-1')]),
      ]);

      await expect(
        service.gather([{ query: 'react' }], WAIT),
      ).resolves.toMatchObject({ degraded: true, unavailable: false });
    });

    it('is neither while a task is still pending', async () => {
      const slow = slowProvider('provider-b');
      const { service } = buildHarness([
        failing('provider-a', 'http'),
        slow.provider,
      ]);

      await expect(
        service.gather([{ query: 'react' }], SHORT_WAIT),
      ).resolves.toEqual({
        ids: [],
        copies: {},
        pending: true,
        degraded: false,
        unavailable: false,
      });
      slow.calls[0].resolve([]);
    });

    it('leaves not_configured out of degraded, and is unavailable without any public provider', async () => {
      const notConfigured = buildHarness([
        failing('provider-a', 'not_configured'),
      ]);
      const none = buildHarness([
        Object.assign(new ProviderA(async () => []), { publicBoard: false }),
      ]);

      await expect(
        notConfigured.service.gather([{ query: 'react' }], WAIT),
      ).resolves.toMatchObject({ degraded: false, unavailable: true });
      await expect(
        none.service.gather([{ query: 'react' }], WAIT),
      ).resolves.toEqual({
        ids: [],
        copies: {},
        pending: false,
        degraded: false,
        unavailable: true,
      });
    });
  });

  it('keeps the gather order: the tasks round robin, then deduplicated', async () => {
    const a = new ProviderA(async () => [
      jobOf('provider-a', 'a-1'),
      jobOf('provider-a', 'a-2'),
    ]);
    const b = new ProviderB(async () => [
      jobOf('provider-b', 'b-1'),
      // The same job as a-2 (same link and title): merged into a-2.
      listing({
        id: 'b-2',
        source: 'provider-b',
        title: 'Engineer provider-a a-2',
        url: 'https://provider-a.example/a-2',
      }),
      jobOf('provider-b', 'b-3'),
    ]);
    const { service, db } = buildHarness([a, b]);

    const answer = await service.gather([{ query: 'react' }], WAIT);

    expect(named(db, answer.ids)).toEqual(['a-1', 'b-1', 'a-2', 'b-3']);
  });

  it('caps the ids at maxIds, in gather order', async () => {
    const many = Array.from({ length: 2001 }, (_, n) =>
      jobOf('provider-a', `a-${n}`),
    );
    const { service, db } = buildHarness([new ProviderA(async () => many)]);

    const answer = await service.gather([{ query: 'react' }], WAIT);

    expect(answer.ids).toHaveLength(2000);
    expect(named(db, answer.ids.slice(-1))).toEqual(['a-1999']);
  });

  it('never calls TheirStack, Jobven, Reed, SerpApi or the OpenWeb Ninja sources, with or without an end user', async () => {
    const paid: JobProvider[] = [
      new TheirStackProvider(),
      new JobvenProvider(),
      new ReedProvider(),
      new SerpApiProvider(),
      new IndeedProvider(),
      new LinkedInProvider(),
      new GoogleJobsProvider(),
      new BingJobsProvider(),
      new MonsterProvider(),
      new GlassdoorProvider(),
      new ZipRecruiterProvider(),
    ];
    const calls = paid.flatMap((provider) => [
      jest
        .spyOn(provider, 'search')
        .mockRejectedValue(new Error('a paid source was called')),
      ...(provider.searchPage
        ? [
            jest
              .spyOn(provider as Required<JobProvider>, 'searchPage')
              .mockRejectedValue(new Error('a paid source was called')),
          ]
        : []),
    ]);
    const open = new ProviderA(async () => [jobOf('provider-a', 'a-1')]);
    const { service, db } = buildHarness([...paid, open]);
    const searches = [
      { query: 'react' },
      { query: 'react', filters: { country: 'GB' } },
    ];

    expect(service.getPublicBoardSources()).toEqual(['provider-a']);
    await service.gather(searches, WAIT);
    await service.gather(searches, { ...WAIT, client });

    for (const call of calls) {
      expect(call).not.toHaveBeenCalled();
    }
    expect(
      new Set(
        db.providerQueryFetch.findUnique.mock.calls.map(
          ([args]) => args.where.source_query_key_filter_key.source,
        ),
      ),
    ).toEqual(new Set(['provider-a']));
  });
});
