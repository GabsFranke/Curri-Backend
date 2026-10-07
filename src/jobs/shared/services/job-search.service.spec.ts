import {
  JobSearchService,
  PROVIDER_BUDGET_MAX_CALLS,
  PROVIDER_BUDGET_MAX_USERS,
  PROVIDER_BUDGET_WINDOW_MS,
} from './job-search.service';
import { DeduplicationService } from '../providers/deduplication.service';
import { ProviderRegistry } from '../providers/provider-registry';
import {
  JobProvider,
  ProviderCallOptions,
} from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';
import { MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE } from '../../types/job-search.types';
import { JobListingCacheService } from '../cache/job-listing-cache.service';
import {
  JobProviderError,
  ProviderBudgetExceededError,
  UnknownJobSourceError,
} from '../errors/job-errors';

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

function makeLogger() {
  return {
    warn: jest.fn(),
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  };
}

function listing(overrides: Partial<JobListing> = {}): JobListing {
  return {
    id: 'job-1',
    title: 'Software Engineer',
    company: 'ACME Corp',
    description: 'Build things',
    url: 'https://example.com/jobs/1',
    location: 'Berlin, Germany',
    postedDate: new Date('2026-01-01T00:00:00Z'),
    source: 'provider-a',
    ...overrides,
  };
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

interface Harness {
  service: JobSearchService;
  logger: ReturnType<typeof makeLogger>;
  prisma: { hiddenJob: { findMany: jest.Mock } };
  registry: ProviderRegistry;
  cache: JobListingCacheService;
}

function buildHarness(providers: JobProvider[] = []): Harness {
  const registry = new ProviderRegistry();
  providers.forEach((provider) => registry.register(provider));

  const logger = makeLogger();
  const prisma = { hiddenJob: { findMany: jest.fn().mockResolvedValue([]) } };
  const cache = new JobListingCacheService();

  const service = new JobSearchService(
    registry,
    new DeduplicationService(),
    prisma as never,
    logger as never,
    cache,
  );

  return { service, logger, prisma, registry, cache };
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

    it('forwards each query verbatim, including provider-side filters', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      const query: SearchQuery = {
        query: 'react developer',
        filters: { remote: true, location: 'Berlin' },
        providerConfig: { pages: 2 },
      };
      await service.search([query]);

      expect(provider.search).toHaveBeenCalledWith(query, {
        signal: expect.any(AbortSignal),
      });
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

      const result = await service.search(
        [{ query: '1' }, { query: '2' }],
        undefined,
        {
          limit: MAX_PAGE_SIZE,
        },
      );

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

      const result = await service.search([{ query: 'react' }], undefined, {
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

      await service.search([{ query: 'react' }], undefined, {
        providerTimeoutMs: 20,
      });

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

    it('ignores a provider that returns a non-array result', async () => {
      const rogue = new ProviderA(
        async () => ({ data: [] }) as unknown as JobListing[],
      );
      const { service, logger } = buildHarness([rogue]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.jobs).toEqual([]);
      expect(result.degraded).toBe(true);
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
      expect(result.failures).toEqual([]);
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
      const { service } = buildHarness([provider]);

      const result = await service.search([
        { query: 'react' },
        { query: 'frontend' },
        { query: 'javascript' },
      ]);

      expect(provider.search).toHaveBeenCalledTimes(3);
      expect(result.total).toBe(1);
    });
  });

  describe('hidden jobs', () => {
    it('excludes hidden jobs when a userId is supplied', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'keep', url: 'https://example.com/jobs/keep' }),
        listing({ id: 'hide-me', url: 'https://example.com/jobs/hide' }),
      ]);
      const { service, prisma } = buildHarness([provider]);

      prisma.hiddenJob.findMany.mockResolvedValue([
        { source: 'provider-a', external_job_id: 'hide-me' },
      ]);

      const result = await service.search([{ query: 'react' }], 'auth0|user-1');

      expect(prisma.hiddenJob.findMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: 'auth0|user-1',
          external_job_id: { in: ['keep', 'hide-me'] },
        },
        select: { source: true, external_job_id: true },
      });
      expect(result.jobs.map((job) => job.id)).toEqual(['keep']);
      expect(result.total).toBe(1);
    });

    it('scopes the hidden-job lookup to the ids actually in hand', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'a', url: 'https://example.com/jobs/a' }),
        listing({ id: 'b', url: 'https://example.com/jobs/b' }),
      ]);
      const { service, prisma } = buildHarness([provider]);

      await service.search([{ query: 'react' }], 'auth0|user-1');

      const where = prisma.hiddenJob.findMany.mock.calls[0][0].where as {
        external_job_id: { in: string[] };
      };
      expect(where.external_job_id.in.sort()).toEqual(['a', 'b']);
    });

    it('matches hidden jobs case-insensitively on source', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'hide-me', url: 'https://example.com/jobs/hide' }),
      ]);
      const { service, prisma } = buildHarness([provider]);

      prisma.hiddenJob.findMany.mockResolvedValue([
        { source: 'Provider-A', external_job_id: 'hide-me' },
      ]);

      const result = await service.search([{ query: 'react' }], 'auth0|user-1');

      expect(result.jobs).toEqual([]);
    });

    it('hides a merged listing when any of its sources was hidden', async () => {
      const shared = 'https://boards.example.com/jobs/42';
      const providerA = new ProviderA(async () => [
        listing({ id: 'shared', url: shared, source: 'provider-a' }),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'shared', url: shared, source: 'provider-b' }),
      ]);

      const { service, prisma } = buildHarness([providerA, providerB]);
      prisma.hiddenJob.findMany.mockResolvedValue([
        { source: 'provider-b', external_job_id: 'shared' },
      ]);

      const result = await service.search([{ query: 'react' }], 'auth0|user-1');

      expect(result.jobs).toEqual([]);
    });

    it('hides a merged listing whose providers issued different ids', async () => {
      // Regression: deduplication keeps provider-a's listing and discards
      // provider-b's, so the surviving `id` is 'shared-a'. Pairing every source
      // tag with that one id looked for 'provider-b:shared-a' — an id
      // provider-b never issued — and the dismissed job came back.
      const shared = 'https://boards.example.com/jobs/42';
      const providerA = new ProviderA(async () => [
        listing({ id: 'shared-a', url: shared, source: 'provider-a' }),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'shared-b', url: shared, source: 'provider-b' }),
      ]);

      const { service, prisma } = buildHarness([providerA, providerB]);
      prisma.hiddenJob.findMany.mockResolvedValue([
        { source: 'provider-b', external_job_id: 'shared-b' },
      ]);

      const result = await service.search([{ query: 'react' }], 'auth0|user-1');

      expect(result.jobs).toEqual([]);
    });

    it('looks up the ids of every source a merged listing came from', async () => {
      const shared = 'https://boards.example.com/jobs/42';
      const providerA = new ProviderA(async () => [
        listing({ id: 'shared-a', url: shared, source: 'provider-a' }),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'shared-b', url: shared, source: 'provider-b' }),
      ]);

      const { service, prisma } = buildHarness([providerA, providerB]);

      await service.search([{ query: 'react' }], 'auth0|user-1');

      const where = prisma.hiddenJob.findMany.mock.calls[0][0].where as {
        external_job_id: { in: string[] };
      };
      expect(where.external_job_id.in.sort()).toEqual(['shared-a', 'shared-b']);
    });

    it('keeps a merged listing when the hidden id belongs to a different source', async () => {
      // The inverse false positive: 'shared-b' is hidden under provider-c, not
      // under either source this listing actually came from.
      const shared = 'https://boards.example.com/jobs/42';
      const providerA = new ProviderA(async () => [
        listing({ id: 'shared-a', url: shared, source: 'provider-a' }),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'shared-b', url: shared, source: 'provider-b' }),
      ]);

      const { service, prisma } = buildHarness([providerA, providerB]);
      prisma.hiddenJob.findMany.mockResolvedValue([
        { source: 'provider-c', external_job_id: 'shared-b' },
      ]);

      const result = await service.search([{ query: 'react' }], 'auth0|user-1');

      expect(result.jobs.map((job) => job.id)).toEqual(['shared-a']);
    });

    it('hides a listing under its own source and id even when sourceIds omit that pair', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'own-1', sourceIds: { 'provider-b': 'other-9' } }),
      ]);
      const registry = new ProviderRegistry();
      registry.register(provider);
      const prisma = {
        hiddenJob: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              { source: 'provider-a', external_job_id: 'own-1' },
            ]),
        },
      };
      const passThrough = { deduplicate: (jobs: JobListing[]) => jobs };
      const service = new JobSearchService(
        registry,
        passThrough as never,
        prisma as never,
        makeLogger() as never,
        new JobListingCacheService(),
      );

      const result = await service.search([{ query: 'react' }], 'auth0|user-1');

      expect(result.jobs).toEqual([]);
    });

    it('does not query hidden jobs for anonymous searches', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'keep', url: 'https://example.com/jobs/keep' }),
      ]);
      const { service, prisma } = buildHarness([provider]);

      const result = await service.search([{ query: 'react' }]);

      expect(prisma.hiddenJob.findMany).not.toHaveBeenCalled();
      expect(result.total).toBe(1);
    });

    it('returns unfiltered results and logs when the hidden-job lookup fails', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'keep', url: 'https://example.com/jobs/keep' }),
      ]);
      const { service, prisma, logger } = buildHarness([provider]);

      prisma.hiddenJob.findMany.mockRejectedValue(new Error('db down'));

      const result = await service.search([{ query: 'react' }], 'auth0|user-1');

      expect(result.total).toBe(1);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('db down'),
        expect.anything(),
      );
    });
  });

  describe('post-search filters', () => {
    async function searchWith(
      listings: JobListing[],
      options?: Parameters<JobSearchService['search']>[2],
    ) {
      const provider = new ProviderA(async () => listings);
      const { service, logger } = buildHarness([provider]);
      const result = await service.search([{ query: 'q' }], undefined, {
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
      'Backend Engineer — Remote Role',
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
      const { result } = await searchWith(
        [
          listing({ id: 'a', url: 'https://x.com/1', source: 'jsearch' }),
          listing({ id: 'b', url: 'https://x.com/2', source: 'remoteok' }),
          listing({
            id: 'c',
            url: 'https://x.com/3',
            source: 'other',
            sourceTags: ['other', 'JSearch'],
          }),
        ],
        { filters: { sources: ['JSEARCH'] } },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['a', 'c']);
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

    it('filters by match tier using the supplied score resolver', async () => {
      const scores: Record<string, number> = {
        strong: 92,
        moderate: 65,
        weak: 30,
      };
      const { result } = await searchWith(
        [
          listing({ id: 'strong', url: 'https://x.com/1' }),
          listing({ id: 'moderate', url: 'https://x.com/2' }),
          listing({ id: 'weak', url: 'https://x.com/3' }),
        ],
        {
          filters: { matchTier: 'strong' },
          matchScoreResolver: (job) => scores[job.id],
        },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['strong']);
    });

    it('drops unscored listings when a match tier filter is active', async () => {
      const { result } = await searchWith(
        [
          listing({ id: 'scored', url: 'https://x.com/1' }),
          listing({ id: 'unscored', url: 'https://x.com/2' }),
        ],
        {
          filters: { matchTier: 'moderate' },
          matchScoreResolver: (job) => (job.id === 'scored' ? 70 : undefined),
        },
      );

      expect(result.jobs.map((job) => job.id)).toEqual(['scored']);
    });

    it('skips the match tier filter and warns when no resolver is supplied', async () => {
      const { result, logger } = await searchWith(
        [
          listing({ id: 'a', url: 'https://x.com/1' }),
          listing({ id: 'b', url: 'https://x.com/2' }),
        ],
        { filters: { matchTier: 'strong' } },
      );

      expect(result.jobs).toHaveLength(2);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('matchScoreResolver'),
      );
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
    it('re-filters already-aggregated listings without touching providers', () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      const filtered = service.applyFilters(
        [
          listing({ id: 'remote', location: 'Remote' }),
          listing({ id: 'onsite', location: 'Berlin' }),
        ],
        { filters: { remote: true } },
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

    async function paginate(
      count: number,
      options?: Parameters<JobSearchService['search']>[2],
    ) {
      const provider = new ProviderA(async () => manyListings(count));
      const { service } = buildHarness([provider]);
      return service.search([{ query: 'q' }], undefined, options);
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

      const result = await service.search([{ query: 'q' }], undefined, {
        filters: { remote: true },
      });

      expect(result.total).toBe(1);
    });
  });

  describe('input guards', () => {
    it('returns an empty response and calls no provider when every query is blank', async () => {
      const provider = new ProviderA(async () => [listing()]);
      const { service, logger } = buildHarness([provider]);

      const result = await service.search([{ query: '' }, { query: '   ' }]);

      expect(provider.search).not.toHaveBeenCalled();
      expect(result).toEqual({
        jobs: [],
        total: 0,
        offset: 0,
        limit: DEFAULT_PAGE_SIZE,
        hasMore: false,
        degraded: false,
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
        { signal: expect.any(AbortSignal) },
      );
    });

    it('reports a degraded result when no providers are registered', async () => {
      const { service, logger } = buildHarness([]);

      const result = await service.search([{ query: 'react' }]);

      expect(result.total).toBe(0);
      // A misconfigured app must not look like "nothing matched your search".
      expect(result.degraded).toBe(true);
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

    it('collapses duplicate queries into a single provider call', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await service.search([
        { query: 'react' },
        { query: 'react' },
        { query: '  React  ' },
      ]);

      expect(provider.search).toHaveBeenCalledTimes(1);
    });

    it('keeps queries that differ only by filters or provider config', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await service.search([
        { query: 'react' },
        { query: 'react', filters: { remote: true } },
        { query: 'react', providerConfig: { page: 2 } },
      ]);

      expect(provider.search).toHaveBeenCalledTimes(3);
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
      const { service } = buildHarness([provider]);

      const remote = await service.search([{ query: 'q' }], undefined, {
        filters: { remote: true },
      });
      const onSite = await service.search([{ query: 'q' }], undefined, {
        filters: { remote: false },
      });

      expect(remote.jobs.map((job) => job.id)).toEqual([
        'flag-remote',
        'text-remote',
      ]);
      expect(onSite.jobs.map((job) => job.id)).toEqual(['flag-onsite']);
    });
  });

  describe('search cache', () => {
    it('serves a repeated (provider, query) from the cache without calling the provider', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'a', url: 'https://x.com/a' }),
      ]);
      const { service } = buildHarness([provider]);

      const first = await service.search([{ query: 'React' }], 'auth0|u1');
      const second = await service.search([{ query: ' react ' }], 'auth0|u2', {
        offset: 0,
        limit: 5,
      });

      expect(provider.search).toHaveBeenCalledTimes(1);
      expect(second.jobs.map((job) => job.id)).toEqual(['a']);
      expect(second.total).toBe(first.total);
    });

    it('only calls the provider for queries that are not cached yet', async () => {
      const provider = new ProviderA(async (query) => [
        listing({ id: query.query, url: `https://x.com/${query.query}` }),
      ]);
      const { service } = buildHarness([provider]);

      await service.search([{ query: 'react' }]);
      const result = await service.search([
        { query: 'react' },
        { query: 'vue' },
      ]);

      expect(provider.search).toHaveBeenCalledTimes(2);
      expect(provider.search).toHaveBeenLastCalledWith(
        { query: 'vue' },
        { signal: expect.any(AbortSignal) },
      );
      expect(result.jobs.map((job) => job.id)).toEqual(['react', 'vue']);
    });

    it('bypasses and then refreshes the cache when refresh is set', async () => {
      let call = 0;
      const provider = new ProviderA(async () => {
        call += 1;
        return [listing({ id: `v${call}`, url: `https://x.com/v${call}` })];
      });
      const { service } = buildHarness([provider]);

      await service.search([{ query: 'react' }]);
      const refreshed = await service.search([{ query: 'react' }], undefined, {
        refresh: true,
      });
      const afterRefresh = await service.search([{ query: 'react' }]);

      expect(provider.search).toHaveBeenCalledTimes(2);
      expect(refreshed.jobs.map((job) => job.id)).toEqual(['v2']);
      expect(afterRefresh.jobs.map((job) => job.id)).toEqual(['v2']);
    });

    it('does not cache a failed provider call', async () => {
      const provider = new ProviderA(async () => []);
      provider.search
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce([
          listing({ id: 'ok', url: 'https://x.com/ok' }),
        ]);
      const { service } = buildHarness([provider]);

      const failed = await service.search([{ query: 'react' }]);
      const retried = await service.search([{ query: 'react' }]);

      expect(failed.degraded).toBe(true);
      expect(retried.degraded).toBe(false);
      expect(retried.jobs.map((job) => job.id)).toEqual(['ok']);
      expect(provider.search).toHaveBeenCalledTimes(2);
    });

    it('does not cache a non-array provider result', async () => {
      const provider = new ProviderA(
        async () => ({ data: [] }) as unknown as JobListing[],
      );
      const { service } = buildHarness([provider]);

      await service.search([{ query: 'react' }]);
      await service.search([{ query: 'react' }]);

      expect(provider.search).toHaveBeenCalledTimes(2);
    });

    it('reports a provider timeout as a failure and caches nothing', async () => {
      const hanging = new ProviderA(() => new Promise<JobListing[]>(() => {}));
      const { service, cache } = buildHarness([hanging]);

      const result = await service.aggregate([{ query: 'react' }], undefined, {
        providerTimeoutMs: 10,
      });

      expect(result.failures).toEqual([
        {
          provider: 'provider-a',
          query: 'react',
          reason: 'timeout',
        },
      ]);
      expect(
        cache.getSearchResults('provider-a', { query: 'react' }),
      ).toBeUndefined();
    });
  });

  describe('aggregate', () => {
    it('returns deduplicated, hidden-filtered listings without applying filters or pagination', async () => {
      const shared = 'https://boards.example.com/jobs/42';
      const providerA = new ProviderA(async () => [
        listing({ id: 'shared-a', url: shared, source: 'provider-a' }),
        listing({ id: 'hidden', url: 'https://x.com/h', source: 'provider-a' }),
        ...Array.from({ length: MAX_PAGE_SIZE + 5 }, (_unused, index) =>
          listing({
            id: `bulk-${index}`,
            url: `https://x.com/bulk-${index}`,
            source: 'provider-a',
          }),
        ),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'shared-b', url: shared, source: 'provider-b' }),
      ]);
      const { service, prisma } = buildHarness([providerA, providerB]);
      prisma.hiddenJob.findMany.mockResolvedValue([
        { source: 'provider-a', external_job_id: 'hidden' },
      ]);

      const result = await service.aggregate([{ query: 'react' }], 'auth0|u1');

      expect(result.degraded).toBe(false);
      expect(result.failures).toEqual([]);
      expect(result.listings).toHaveLength(MAX_PAGE_SIZE + 6);
      expect(result.listings[0]).toMatchObject({
        id: 'shared-a',
        sourceIds: { 'provider-a': 'shared-a', 'provider-b': 'shared-b' },
      });
      expect(result.listings.map((job) => job.id)).not.toContain('hidden');
    });

    it('indexes every deduplicated listing, including hidden ones, for later lookup', async () => {
      const shared = 'https://boards.example.com/jobs/42';
      const providerA = new ProviderA(async () => [
        listing({ id: 'shared-a', url: shared, source: 'provider-a' }),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'shared-b', url: shared, source: 'provider-b' }),
      ]);
      const { service, prisma, cache } = buildHarness([providerA, providerB]);
      prisma.hiddenJob.findMany.mockResolvedValue([
        { source: 'provider-a', external_job_id: 'shared-a' },
      ]);

      const result = await service.aggregate([{ query: 'react' }], 'auth0|u1');

      expect(result.listings).toEqual([]);
      expect(cache.getListing('provider-a', 'shared-a')?.id).toBe('shared-a');
      expect(cache.getListing('provider-b', 'shared-b')?.id).toBe('shared-a');
    });
  });

  describe('sortListings', () => {
    const jobs = [
      listing({ id: 'old', postedDate: new Date('2026-01-01T00:00:00Z') }),
      listing({ id: 'undated', postedDate: new Date('not a date') }),
      listing({ id: 'new', postedDate: new Date('2026-03-01T00:00:00Z') }),
      listing({ id: 'mid', postedDate: new Date('2026-02-01T00:00:00Z') }),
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

    it('sorts by match score descending with unscored listings last and ties stable', () => {
      const { service } = buildHarness([]);
      const scores: Record<string, number | undefined> = {
        old: 70,
        undated: undefined,
        new: 90,
        mid: 70,
      };

      const sorted = service.sortListings(
        jobs,
        'match',
        (job) => scores[job.id],
      );

      expect(sorted.map((job) => job.id)).toEqual([
        'new',
        'old',
        'mid',
        'undated',
      ]);
    });

    it('treats NaN scores as unscored', () => {
      const { service } = buildHarness([]);

      const sorted = service.sortListings(jobs, 'match', (job) =>
        job.id === 'mid' ? 10 : NaN,
      );

      expect(sorted.map((job) => job.id)).toEqual([
        'mid',
        'old',
        'undated',
        'new',
      ]);
    });

    it('keeps relevance order and warns when match sort has no resolver', () => {
      const { service, logger } = buildHarness([]);

      expect(service.sortListings(jobs, 'match')).toBe(jobs);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('matchScoreResolver'),
      );
    });

    it('is applied by search before pagination', async () => {
      const provider = new ProviderA(async () =>
        jobs.map((job, index) => ({ ...job, url: `https://x.com/${index}` })),
      );
      const { service } = buildHarness([provider]);

      const result = await service.search([{ query: 'q' }], undefined, {
        sort: 'date',
        limit: 2,
      });

      expect(result.jobs.map((job) => job.id)).toEqual(['new', 'mid']);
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

  describe('getJob', () => {
    it('serves a listing seen in a recent search from the cache', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'abc', url: 'https://x.com/abc', source: 'provider-a' }),
      ]);
      const { service } = buildHarness([provider]);
      await service.search([{ query: 'react' }]);

      const job = await service.getJob('provider-a', 'abc');

      expect(job?.id).toBe('abc');
      expect(provider.getJob).not.toHaveBeenCalled();
    });

    it('resolves a merged listing under a dropped source id', async () => {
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

      expect(job?.id).toBe('shared-a');
      expect(providerB.getJob).not.toHaveBeenCalled();
    });

    it('falls back to the provider on a cache miss and caches the result', async () => {
      const fetched = listing({ id: 'remote-1', source: 'provider-a' });
      const provider = new ProviderA(
        async () => [],
        async () => fetched,
      );
      const { service } = buildHarness([provider]);

      const first = await service.getJob('provider-a', 'remote-1');
      const second = await service.getJob('provider-a', 'remote-1');

      expect(first).toBe(fetched);
      expect(second).toBe(fetched);
      expect(provider.getJob).toHaveBeenCalledTimes(1);
      expect(provider.getJob).toHaveBeenCalledWith('remote-1', {
        signal: expect.any(AbortSignal),
      });
    });

    it('returns null when the provider does not know the id', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await expect(service.getJob('provider-a', 'nope')).resolves.toBeNull();
    });

    it('throws UnknownJobSourceError for an unregistered source', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await expect(service.getJob('nope', 'x')).rejects.toBeInstanceOf(
        UnknownJobSourceError,
      );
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

  describe('resolveJobs', () => {
    it('resolves cached refs without provider calls and reports unknown ones as missing', async () => {
      const provider = new ProviderA(async () => [
        listing({ id: 'a', url: 'https://x.com/a', source: 'provider-a' }),
      ]);
      const { service } = buildHarness([provider]);
      await service.search([{ query: 'react' }]);

      const result = await service.resolveJobs([
        { source: 'provider-a', jobId: 'a' },
        { source: 'unknown', jobId: 'a' },
        { source: 'provider-a', jobId: 'gone' },
      ]);

      expect(result.found.map((job) => job.id)).toEqual(['a']);
      expect(result.missing).toEqual([
        { source: 'unknown', jobId: 'a' },
        { source: 'provider-a', jobId: 'gone' },
      ]);
      expect(provider.getJob).toHaveBeenCalledTimes(1);
      expect(provider.getJob).toHaveBeenCalledWith('gone', {
        signal: expect.any(AbortSignal),
      });
    });

    it('fetches cache misses from the provider', async () => {
      const provider = new ProviderA(
        async () => [],
        async (id) => (id === 'x' ? listing({ id: 'x' }) : null),
      );
      const { service } = buildHarness([provider]);

      const result = await service.resolveJobs([
        { source: 'provider-a', jobId: 'x' },
        { source: 'provider-a', jobId: 'y' },
      ]);

      expect(result.found.map((job) => job.id)).toEqual(['x']);
      expect(result.missing).toEqual([{ source: 'provider-a', jobId: 'y' }]);
    });

    it('makes no provider call when allowProviderFetch is false', async () => {
      const provider = new ProviderA(
        async () => [],
        async () => listing({ id: 'x' }),
      );
      const { service } = buildHarness([provider]);

      const result = await service.resolveJobs(
        [{ source: 'provider-a', jobId: 'x' }],
        { allowProviderFetch: false },
      );

      expect(result).toEqual({
        found: [],
        missing: [{ source: 'provider-a', jobId: 'x' }],
      });
      expect(provider.getJob).not.toHaveBeenCalled();
    });

    it('reports refs whose provider call fails as missing and logs them', async () => {
      const provider = new ProviderA(
        async () => [],
        async () => {
          throw new JobProviderError('provider-a', 'http', 'down');
        },
      );
      const { service, logger } = buildHarness([provider]);

      const result = await service.resolveJobs([
        { source: 'provider-a', jobId: 'x' },
      ]);

      expect(result).toEqual({
        found: [],
        missing: [{ source: 'provider-a', jobId: 'x' }],
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('provider-a:x'),
      );
    });

    it('collapses repeated refs and refs to the same merged listing', async () => {
      const shared = 'https://boards.example.com/jobs/42';
      const providerA = new ProviderA(async () => [
        listing({ id: 'shared-a', url: shared, source: 'provider-a' }),
      ]);
      const providerB = new ProviderB(async () => [
        listing({ id: 'shared-b', url: shared, source: 'provider-b' }),
      ]);
      const { service } = buildHarness([providerA, providerB]);
      await service.search([{ query: 'react' }]);

      const result = await service.resolveJobs([
        { source: 'provider-a', jobId: 'shared-a' },
        { source: 'Provider-A', jobId: 'shared-a' },
        { source: 'provider-b', jobId: 'shared-b' },
      ]);

      expect(result.found.map((job) => job.id)).toEqual(['shared-a']);
      expect(result.missing).toEqual([]);
    });

    it('runs at most 4 provider fetches at a time', async () => {
      let inFlight = 0;
      let maxInFlight = 0;
      const provider = new ProviderA(
        async () => [],
        async (id) => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 5));
          inFlight -= 1;
          return listing({ id, source: 'provider-a' });
        },
      );
      const { service } = buildHarness([provider]);

      const refs = Array.from({ length: 10 }, (_unused, index) => ({
        source: 'provider-a',
        jobId: `j${index}`,
      }));
      const result = await service.resolveJobs(refs);

      expect(result.found.map((job) => job.id)).toEqual(
        refs.map((ref) => ref.jobId),
      );
      expect(provider.getJob).toHaveBeenCalledTimes(10);
      expect(maxInFlight).toBe(4);
    });
  });

  describe('provider budget', () => {
    const USER = 'auth0|budget-user';
    const queries = (count: number, prefix = 'q') =>
      Array.from({ length: count }, (_, i) => ({ query: `${prefix}${i}` }));
    const refs = (count: number, prefix = 'job') =>
      Array.from({ length: count }, (_, i) => ({
        source: 'provider-a',
        jobId: `${prefix}${i}`,
      }));
    let now: number;

    beforeEach(() => {
      now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('rejects a search whose cache misses exceed the user budget, without calling the provider', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await service.aggregate(queries(PROVIDER_BUDGET_MAX_CALLS), USER);
      expect(provider.search).toHaveBeenCalledTimes(PROVIDER_BUDGET_MAX_CALLS);

      await expect(
        service.aggregate([{ query: 'one more' }], USER),
      ).rejects.toBeInstanceOf(ProviderBudgetExceededError);
      expect(provider.search).toHaveBeenCalledTimes(PROVIDER_BUDGET_MAX_CALLS);
    });

    it('never counts cached search results', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      for (let i = 0; i < 100; i++) {
        await service.aggregate([{ query: 'react' }], USER);
      }
      await service.aggregate(
        queries(PROVIDER_BUDGET_MAX_CALLS - 1, 'new'),
        USER,
      );

      expect(provider.search).toHaveBeenCalledTimes(PROVIDER_BUDGET_MAX_CALLS);
      await expect(
        service.aggregate([{ query: 'react' }], USER, { refresh: true }),
      ).rejects.toBeInstanceOf(ProviderBudgetExceededError);
    });

    it('does not budget anonymous searches', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await service.aggregate(queries(PROVIDER_BUDGET_MAX_CALLS + 5));

      expect(provider.search).toHaveBeenCalledTimes(
        PROVIDER_BUDGET_MAX_CALLS + 5,
      );
    });

    it('keeps budgets per user', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);

      await service.aggregate(queries(PROVIDER_BUDGET_MAX_CALLS), USER);

      await expect(
        service.aggregate([{ query: 'other' }], 'auth0|someone-else'),
      ).resolves.toBeDefined();
    });

    it('starts a new window after 10 minutes and reports when to retry', async () => {
      const provider = new ProviderA(async () => []);
      const { service } = buildHarness([provider]);
      await service.aggregate(queries(PROVIDER_BUDGET_MAX_CALLS), USER);

      now += 60_000;
      const error: unknown = await service
        .aggregate([{ query: 'late' }], USER)
        .catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(ProviderBudgetExceededError);
      expect((error as ProviderBudgetExceededError).retryAfterSeconds).toBe(
        (PROVIDER_BUDGET_WINDOW_MS - 60_000) / 1000,
      );

      now += PROVIDER_BUDGET_WINDOW_MS;
      await expect(
        service.aggregate([{ query: 'late' }], USER),
      ).resolves.toBeDefined();
    });

    it('counts resolveJobs provider fetches but not cache hits', async () => {
      const provider = new ProviderA(
        async () => [listing({ id: 'cached', url: 'https://x.com/cached' })],
        async (id) => listing({ id, url: `https://x.com/${id}` }),
      );
      const { service } = buildHarness([provider]);
      await service.search([{ query: 'react' }]);

      await service.resolveJobs(
        [
          { source: 'provider-a', jobId: 'cached' },
          ...refs(PROVIDER_BUDGET_MAX_CALLS),
        ],
        { userId: USER },
      );
      expect(provider.getJob).toHaveBeenCalledTimes(PROVIDER_BUDGET_MAX_CALLS);

      await expect(
        service.resolveJobs(refs(1, 'extra'), { userId: USER }),
      ).rejects.toBeInstanceOf(ProviderBudgetExceededError);
      await expect(
        service.resolveJobs([{ source: 'provider-a', jobId: 'cached' }], {
          userId: USER,
        }),
      ).resolves.toMatchObject({ found: [{ id: 'cached' }] });
      expect(provider.getJob).toHaveBeenCalledTimes(PROVIDER_BUDGET_MAX_CALLS);
    });

    it('counts getJob provider calls made for a user', async () => {
      const provider = new ProviderA(
        async () => [],
        async () => null,
      );
      const { service } = buildHarness([provider]);

      for (let i = 0; i < PROVIDER_BUDGET_MAX_CALLS; i++) {
        await service.getJob('provider-a', `id-${i}`, { userId: USER });
      }

      await expect(
        service.getJob('provider-a', 'id-last', { userId: USER }),
      ).rejects.toBeInstanceOf(ProviderBudgetExceededError);
      expect(provider.getJob).toHaveBeenCalledTimes(PROVIDER_BUDGET_MAX_CALLS);
    });

    it('tracks a bounded number of users, forgetting the least recently active', async () => {
      const provider = new ProviderA(
        async () => [],
        async () => null,
      );
      const { service } = buildHarness([provider]);
      await service.aggregate(queries(PROVIDER_BUDGET_MAX_CALLS), USER);

      for (let i = 0; i < PROVIDER_BUDGET_MAX_USERS; i++) {
        await service.getJob('provider-a', `id-${i}`, { userId: `u-${i}` });
      }

      // USER's exhausted budget was evicted, so USER starts over.
      await expect(
        service.aggregate([{ query: 'after eviction' }], USER),
      ).resolves.toBeDefined();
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
