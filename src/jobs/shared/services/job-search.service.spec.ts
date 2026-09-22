import { JobSearchService } from './job-search.service';
import { DeduplicationService } from '../providers/deduplication.service';
import { ProviderRegistry } from '../providers/provider-registry';
import { JobProvider } from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';
import { MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE } from '../../types/job-search.types';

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

/** Provider returning a fixed set of listings, one per call. */
class StubProvider implements JobProvider {
  readonly search: jest.Mock<Promise<JobListing[]>, [SearchQuery]>;

  constructor(impl: (query: SearchQuery) => Promise<JobListing[]>) {
    this.search = jest.fn(impl);
  }
}

class ProviderA extends StubProvider {}
class ProviderB extends StubProvider {}

interface Harness {
  service: JobSearchService;
  logger: ReturnType<typeof makeLogger>;
  prisma: { hiddenJob: { findMany: jest.Mock } };
  registry: ProviderRegistry;
}

function buildHarness(providers: JobProvider[] = []): Harness {
  const registry = new ProviderRegistry();
  providers.forEach((provider) => registry.register(provider));

  const logger = makeLogger();
  const prisma = { hiddenJob: { findMany: jest.fn().mockResolvedValue([]) } };

  const service = new JobSearchService(
    registry,
    new DeduplicationService(),
    prisma as never,
    logger as never,
  );

  return { service, logger, prisma, registry };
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

      expect(provider.search).toHaveBeenCalledWith(query);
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
      expect(result.failures).toEqual([
        {
          provider: 'ProviderB',
          query: 'react',
          reason: 'upstream exploded',
        },
      ]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('ProviderB'),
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
      expect(result.failures[0].provider).toBe('ProviderB');
      expect(result.failures[0].reason).toContain('20ms');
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
      expect(provider.search).toHaveBeenCalledWith({ query: 'react' });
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
          reason: 'No job providers are registered',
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
});
