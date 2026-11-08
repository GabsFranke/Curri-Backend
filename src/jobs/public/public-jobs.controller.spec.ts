import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { CustomThrottlerGuard } from '../../common/guards/throttle.guard';
import { JwksService } from '../../auth/jwks.service';
import {
  JobProviderError,
  UnknownJobSourceError,
} from '../shared/errors/job-errors';
import { JobPostingsService } from '../shared/postings/job-postings.service';
import { listingToPostingData } from '../shared/postings/posting.mapper';
import { DeduplicationService } from '../shared/providers/deduplication.service';
import { ProviderRegistry } from '../shared/providers/provider-registry';
import { JobSearchService } from '../shared/services/job-search.service';
import { JobListing } from '../types/job.types';
import { JobSearchResponse } from '../types/job-search.types';
import {
  EMPTY_QUERY_MESSAGE,
  NO_RESULTS_MESSAGE,
  PUBLIC_DETAIL_CACHE_CONTROL,
  PUBLIC_SEARCH_CACHE_CONTROL,
  PUBLIC_SEARCH_INCOMPLETE_CACHE_CONTROL,
  PublicJobsController,
} from './public-jobs.controller';
import {
  JOBS_CLIENT_IP_HEADER,
  JOBS_SSR_KEY_HEADER,
  PUBLIC_JOB_DETAIL_SSR_RATE_LIMIT,
} from './public-throttle.util';

const LONG_DESCRIPTION = 'Build accessible React interfaces.\n\n'.repeat(60);

function listing(overrides: Partial<JobListing> = {}): JobListing {
  return {
    id: 'fx-01',
    source: 'fixture',
    title: 'Senior React Engineer',
    company: 'Quillberry Health',
    description: LONG_DESCRIPTION,
    url: 'https://jobs.example.com/fx-01',
    location: 'Remote (US)',
    isRemote: true,
    employmentType: 'FULLTIME',
    salaryMin: 140000,
    salaryMax: 170000,
    salaryCurrency: 'USD',
    postedDate: new Date('2026-10-01T12:00:00.000Z'),
    sourceIds: { fixture: 'fx-01' },
    ...overrides,
  };
}

function searchResult(
  overrides: Partial<JobSearchResponse> = {},
): JobSearchResponse {
  return {
    jobs: [listing()],
    total: 1,
    offset: 0,
    limit: 20,
    hasMore: false,
    degraded: false,
    unavailable: false,
    failures: [],
    ...overrides,
  };
}

type SearchServiceMock = {
  search: jest.Mock;
  getJob: jest.Mock;
  getPublicBoardSources: jest.Mock;
  getListingTerms: jest.Mock;
};

function createSearchService(): SearchServiceMock {
  return {
    search: jest.fn().mockResolvedValue(searchResult()),
    getJob: jest.fn().mockResolvedValue(listing()),
    getPublicBoardSources: jest.fn().mockReturnValue(['fixture']),
    getListingTerms: jest.fn((source: string) =>
      source === 'himalayas'
        ? { attributionName: 'Himalayas', syndicationAllowed: false }
        : { attributionName: null, syndicationAllowed: true },
    ),
  };
}

/** A stored Himalayas listing, as the search service returns it. */
function himalayasListing(): JobListing {
  return listing({
    id: 'acme--backend-engineer',
    source: 'himalayas',
    url: 'https://himalayas.app/companies/acme/jobs/backend-engineer',
    location: 'Remote: Argentina',
    locationRestrictions: ['AR'],
    timezoneRestrictions: [-3],
    remoteScope: 'restricted',
    expiresAt: new Date('2026-12-01T00:00:00.000Z'),
    sourceIds: undefined,
  });
}

/** Same pipeline as `main.ts` (pipe options, filter, prefix) plus the global throttler guard. */
async function createApp(
  searchService: SearchServiceMock,
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ThrottlerModule.forRoot([{ name: 'long', ttl: 60_000, limit: 200 }]),
    ],
    controllers: [PublicJobsController],
    providers: [
      { provide: APP_GUARD, useClass: CustomThrottlerGuard },
      // What the guard gets from the global AuthModule in the app
      { provide: JwksService, useValue: { isKnownKey: () => false } },
      { provide: ConfigService, useValue: { get: () => undefined } },
      { provide: JobSearchService, useValue: searchService },
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost)));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.setGlobalPrefix('api/v1');
  await app.init();
  return app;
}

describe('PublicJobsController (HTTP)', () => {
  let app: INestApplication;
  let searchService: SearchServiceMock;

  beforeEach(async () => {
    searchService = createSearchService();
    app = await createApp(searchService);
  });

  afterEach(async () => {
    await app.close();
    delete process.env.JOBS_SSR_SHARED_KEY;
  });

  const get = (path: string) =>
    request(app.getHttpServer()).get(`/api/v1/jobs${path}`);

  describe('GET /jobs/search', () => {
    it('returns snippet listings without auth and sets the search Cache-Control', async () => {
      const res = await get('/search?q=react').expect(200);

      expect(res.headers['cache-control']).toBe(PUBLIC_SEARCH_CACHE_CONTROL);
      expect(res.body).toEqual({
        jobs: [
          expect.objectContaining({
            id: 'fx-01',
            source: 'fixture',
            postedDate: '2026-10-01T12:00:00.000Z',
          }),
        ],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
        degraded: false,
        unavailable: false,
        providers: ['fixture'],
      });
      const [job] = res.body.jobs;
      expect(job.description.length).toBeLessThanOrEqual(500);
      expect(job.description).not.toContain('\n');
      expect(job.sourceIds).toBeUndefined();

      expect(searchService.search).toHaveBeenCalledWith(
        [{ query: 'react', filters: undefined }],
        {
          filters: { remote: undefined, sources: undefined },
          offset: 0,
          limit: 20,
        },
      );
    });

    it("passes the visitor's IP and User-Agent to the search, in memory", async () => {
      // The test request comes from loopback, a non-public address.
      process.env.JOBS_ALLOW_PRIVATE_CLIENT_IP = 'true';
      try {
        await get('/search?q=react')
          .set('User-Agent', 'Mozilla/5.0 (test)')
          .expect(200);
      } finally {
        delete process.env.JOBS_ALLOW_PRIVATE_CLIENT_IP;
      }

      expect(searchService.search).toHaveBeenCalledWith(
        [{ query: 'react', filters: undefined }],
        expect.objectContaining({
          client: { ip: expect.any(String), userAgent: 'Mozilla/5.0 (test)' },
        }),
      );
    });

    it('passes no client from a non-public address (a proxy without trust proxy)', async () => {
      await get('/search?q=react')
        .set('User-Agent', 'Mozilla/5.0 (test)')
        .expect(200);

      const [, options] = searchService.search.mock.calls[0] as [
        unknown,
        { client?: unknown },
      ];
      expect(options.client).toBeUndefined();
    });

    it('credits the source of each listing and reports its reach and terms', async () => {
      searchService.search.mockResolvedValue(
        searchResult({ jobs: [listing(), himalayasListing()], total: 2 }),
      );

      const res = await get('/search?q=backend').expect(200);

      expect(res.body.jobs[0]).toMatchObject({
        attribution: null,
        syndicationAllowed: true,
        remoteScope: null,
        locationRestrictions: [],
      });
      expect(res.body.jobs[1]).toMatchObject({
        attribution: {
          name: 'Himalayas',
          url: 'https://himalayas.app/companies/acme/jobs/backend-engineer',
        },
        syndicationAllowed: false,
        remoteScope: 'restricted',
        locationRestrictions: ['AR'],
        timezoneRestrictions: [-3],
        expiresAt: '2026-12-01T00:00:00.000Z',
      });
      expect(searchService.getListingTerms).toHaveBeenCalledWith('himalayas');
    });

    it.each([['/search'], ['/search?q='], ['/search?q=%20%20%20']])(
      'returns the hint message for an empty q without searching (%s)',
      async (path) => {
        const res = await get(path).expect(200);

        expect(res.body).toEqual({
          jobs: [],
          total: 0,
          page: 1,
          limit: 20,
          hasMore: false,
          degraded: false,
          unavailable: false,
          message: EMPTY_QUERY_MESSAGE,
          providers: ['fixture'],
        });
        expect(res.headers['cache-control']).toBe(PUBLIC_SEARCH_CACHE_CONTROL);
        expect(searchService.search).not.toHaveBeenCalled();
      },
    );

    it('keeps remote=false as false despite implicit conversion', async () => {
      await get('/search?q=react&remote=false').expect(200);

      const [queries, options] = searchService.search.mock.calls[0];
      expect(options.filters.remote).toBe(false);
      // false is a post-filter only, so it shares the unfiltered log entry.
      expect(queries).toEqual([{ query: 'react', filters: undefined }]);
    });

    it('passes remote=true to the provider query and the post-filter', async () => {
      await get('/search?q=react&remote=true').expect(200);

      const [queries, options] = searchService.search.mock.calls[0];
      expect(options.filters.remote).toBe(true);
      expect(queries).toEqual([{ query: 'react', filters: { remote: true } }]);
    });

    it('trims q before searching', async () => {
      await get('/search?q=%20react%20dev%20').expect(200);

      expect(searchService.search.mock.calls[0][0]).toEqual([
        { query: 'react dev', filters: undefined },
      ]);
    });

    it('maps page and limit to offset and echoes the page', async () => {
      searchService.search.mockResolvedValue(
        searchResult({ total: 45, offset: 20, limit: 10, hasMore: true }),
      );

      const res = await get('/search?q=react&page=3&limit=10').expect(200);

      expect(searchService.search.mock.calls[0][1]).toMatchObject({
        offset: 20,
        limit: 10,
      });
      expect(res.body).toMatchObject({
        page: 3,
        limit: 10,
        total: 45,
        hasMore: true,
      });
    });

    it.each([
      ['remote=yes'],
      ['remote=1'],
      ['limit=500'],
      ['limit=0'],
      ['page=0'],
      ['page=51'],
      ['page=abc'],
      [`q=${'a'.repeat(201)}`],
      ['source=Fixture'],
      ['q=a&q=b'],
      ['unexpected=1'],
    ])('returns 400 for invalid query %s', async (query) => {
      const res = await get(`/search?q=react&${query}`).expect(400);

      expect(res.body.statusCode).toBe(400);
      expect(searchService.search).not.toHaveBeenCalled();
    });

    it('returns 400 UNKNOWN_SOURCE for an unregistered source without searching', async () => {
      const res = await get('/search?q=react&source=jsearch').expect(400);

      expect(res.body.message).toMatchObject({
        statusCode: 400,
        error: 'Bad Request',
        code: 'UNKNOWN_SOURCE',
      });
      expect(searchService.search).not.toHaveBeenCalled();
    });

    it('filters by a registered source', async () => {
      await get('/search?q=react&source=fixture').expect(200);

      expect(searchService.search.mock.calls[0][1].filters).toEqual({
        remote: undefined,
        sources: ['fixture'],
      });
    });

    it('adds the no-results message when nothing matched', async () => {
      searchService.search.mockResolvedValue(
        searchResult({ jobs: [], total: 0 }),
      );

      const res = await get('/search?q=zzzz').expect(200);

      expect(res.body.message).toBe(NO_RESULTS_MESSAGE);
      expect(res.body.jobs).toEqual([]);
    });

    it('reports degraded without exposing provider failure details', async () => {
      searchService.search.mockResolvedValue(
        searchResult({
          degraded: true,
          failures: [
            { provider: 'fixture', query: 'react', reason: 'rate_limited' },
          ],
        }),
      );

      const res = await get('/search?q=react').expect(200);

      expect(res.body.degraded).toBe(true);
      expect(res.body.failures).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('rate_limited');
    });

    it('reports unavailable when every source failed and nothing was found', async () => {
      searchService.search.mockResolvedValue(
        searchResult({
          jobs: [],
          total: 0,
          degraded: true,
          unavailable: true,
          failures: [
            { provider: 'fixture', query: 'react', reason: 'unavailable' },
          ],
        }),
      );

      const res = await get('/search?q=react').expect(200);

      expect(res.body).toMatchObject({
        jobs: [],
        total: 0,
        degraded: true,
        unavailable: true,
      });
      // An outage is not "nothing matched".
      expect(res.body).not.toHaveProperty('message');
      expect(res.headers['cache-control']).toBe(
        PUBLIC_SEARCH_INCOMPLETE_CACHE_CONTROL,
      );
    });

    it('caches a degraded result briefly', async () => {
      searchService.search.mockResolvedValue(
        searchResult({
          degraded: true,
          failures: [
            { provider: 'fixture', query: 'react', reason: 'timeout' },
          ],
        }),
      );

      const res = await get('/search?q=react').expect(200);

      expect(res.headers['cache-control']).toBe(
        PUBLIC_SEARCH_INCOMPLETE_CACHE_CONTROL,
      );
      expect(PUBLIC_SEARCH_INCOMPLETE_CACHE_CONTROL).toBe(
        'public, max-age=0, s-maxage=30',
      );
    });
  });

  describe('GET /jobs/:source/:jobId', () => {
    it('returns the full description and sets the detail Cache-Control', async () => {
      const res = await get('/fixture/fx-01').expect(200);

      expect(res.headers['cache-control']).toBe(PUBLIC_DETAIL_CACHE_CONTROL);
      expect(res.body.job).toMatchObject({
        id: 'fx-01',
        source: 'fixture',
        description: LONG_DESCRIPTION,
        isRemote: true,
        salaryMin: 140000,
      });
      expect(res.body.job.sourceIds).toBeUndefined();
      expect(searchService.getJob).toHaveBeenCalledWith('fixture', 'fx-01');
    });

    it('never exposes the USD salaries of a stored posting', async () => {
      searchService.getJob.mockResolvedValue({
        ...listing(),
        salaryMinUsd: 140000,
        salaryMaxUsd: 170000,
      });
      searchService.search.mockResolvedValue({
        jobs: [{ ...listing(), salaryMinUsd: 140000 }],
        total: 1,
        offset: 0,
        limit: 20,
        hasMore: false,
        degraded: false,
        unavailable: false,
        failures: [],
      });

      const detail = await get('/fixture/fx-01').expect(200);
      const search = await get('/search?q=react').expect(200);

      expect(detail.body.job.salaryMin).toBe(140000);
      expect(detail.body.job).not.toHaveProperty('salaryMinUsd');
      expect(detail.body.job).not.toHaveProperty('salaryMaxUsd');
      expect(search.body.jobs[0]).not.toHaveProperty('salaryMinUsd');
    });

    it('marks a non-syndicatable posting and credits its source', async () => {
      searchService.getJob.mockResolvedValue(himalayasListing());

      const res = await get('/himalayas/acme--backend-engineer').expect(200);

      expect(res.body.job).toMatchObject({
        source: 'himalayas',
        attribution: {
          name: 'Himalayas',
          url: 'https://himalayas.app/companies/acme/jobs/backend-engineer',
        },
        syndicationAllowed: false,
        remoteScope: 'restricted',
      });
    });

    it('passes the URL-decoded job id', async () => {
      const id = 'Ab/c+d==';

      await get(`/fixture/${encodeURIComponent(id)}`).expect(200);

      expect(searchService.getJob).toHaveBeenCalledWith('fixture', id);
    });

    it('returns 404 JOB_NOT_FOUND without a public Cache-Control', async () => {
      searchService.getJob.mockResolvedValue(null);

      const res = await get('/fixture/missing').expect(404);

      expect(res.body.message).toEqual({
        statusCode: 404,
        error: 'Not Found',
        code: 'JOB_NOT_FOUND',
        message: 'Job not found',
      });
      expect(res.headers['cache-control']).toBeUndefined();
    });

    it('returns 400 UNKNOWN_SOURCE when no provider serves the source', async () => {
      searchService.getJob.mockRejectedValue(
        new UnknownJobSourceError('jsearch'),
      );

      const res = await get('/jsearch/abc').expect(400);

      expect(res.body.message).toMatchObject({ code: 'UNKNOWN_SOURCE' });
    });

    it('returns 503 PROVIDER_UNAVAILABLE when the provider is down', async () => {
      searchService.getJob.mockRejectedValue(
        new JobProviderError(
          'fixture',
          'timeout',
          'socket hang up at 10.0.0.1',
        ),
      );

      const res = await get('/fixture/fx-01').expect(503);

      expect(res.body.message).toMatchObject({
        statusCode: 503,
        error: 'Service Unavailable',
        code: 'PROVIDER_UNAVAILABLE',
      });
      expect(JSON.stringify(res.body)).not.toContain('10.0.0.1');
      expect(res.headers['cache-control']).toBeUndefined();
    });

    it.each([
      ['an uppercase source', '/Fixture/fx-01'],
      ['a source starting with a digit', '/1fixture/fx-01'],
      ['a job id over 512 chars', `/fixture/${'x'.repeat(513)}`],
      ['a control character in the job id', '/fixture/fx%0A01'],
    ])('returns 400 for %s', async (_label, path) => {
      await get(path).expect(400);

      expect(searchService.getJob).not.toHaveBeenCalled();
    });
  });

  describe('rate limit (60/min per tracked client)', () => {
    async function hit(times: number, headers: Record<string, string> = {}) {
      const statuses: number[] = [];
      for (let i = 0; i < times; i++) {
        const res = await get('/search').set(headers);
        statuses.push(res.status);
      }
      return statuses;
    }

    it('answers the 61st request from one client with 429', async () => {
      const statuses = await hit(60);
      expect(statuses.every((status) => status === 200)).toBe(true);

      const res = await get('/search');

      expect(res.status).toBe(429);
      expect(res.body.message).toBe('ThrottlerException: Too Many Requests');
    });

    it('tracks SSR requests per forwarded client IP when the key matches', async () => {
      process.env.JOBS_SSR_SHARED_KEY = 'ssr-secret';
      const ssr = (ip: string) => ({
        [JOBS_SSR_KEY_HEADER]: 'ssr-secret',
        [JOBS_CLIENT_IP_HEADER]: ip,
      });

      expect(await hit(60, ssr('203.0.113.7'))).not.toContain(429);
      expect(await hit(1, ssr('198.51.100.9'))).toEqual([200]);
      expect(await hit(1, ssr('203.0.113.7'))).toEqual([429]);
    });

    it('ignores a forwarded client IP sent without the SSR key', async () => {
      process.env.JOBS_SSR_SHARED_KEY = 'ssr-secret';
      const statuses: number[] = [];
      for (let i = 0; i < 60; i++) {
        const res = await get('/search').set(
          JOBS_CLIENT_IP_HEADER,
          `192.0.2.${i}`,
        );
        statuses.push(res.status);
      }
      expect(statuses).not.toContain(429);

      const spoofed = await get('/search')
        .set(JOBS_SSR_KEY_HEADER, 'wrong-key')
        .set(JOBS_CLIENT_IP_HEADER, '192.0.2.200');

      expect(spoofed.status).toBe(429);
    });

    it("lets the SSR server read a job's detail past 60 a minute for one client (a crawler), never anyone else", async () => {
      process.env.JOBS_SSR_SHARED_KEY = 'ssr-secret';
      const detail = (headers: Record<string, string> = {}) =>
        get('/fixture/fx-01').set(headers);
      const crawler = {
        [JOBS_SSR_KEY_HEADER]: 'ssr-secret',
        [JOBS_CLIENT_IP_HEADER]: '66.249.66.1',
      };

      const forwarded: number[] = [];
      for (let i = 0; i < 120; i++) {
        forwarded.push((await detail(crawler)).status);
      }
      expect(forwarded).not.toContain(429);
      expect(PUBLIC_JOB_DETAIL_SSR_RATE_LIMIT).toBe(600);

      const direct: number[] = [];
      for (let i = 0; i < 61; i++) {
        direct.push((await detail()).status);
      }
      expect(direct.slice(0, 60)).not.toContain(429);
      expect(direct[60]).toBe(429);
      expect((await detail({ [JOBS_SSR_KEY_HEADER]: 'wrong' })).status).toBe(
        429,
      );
    });
  });
});

describe('GET /jobs/:source/:jobId over the posting store (D17)', () => {
  /** The real search service over a stubbed posting store and provider. */
  async function createStoreApp(
    stored: JobListing[],
    setUpRegistry: (registry: ProviderRegistry) => void = () => undefined,
  ) {
    const rows = stored.map((job, index) => ({
      id: `posting-${index}`,
      first_seen_at: new Date(),
      created_at: new Date(),
      updated_at: new Date(),
      ...listingToPostingData(job, new Date())!,
    }));
    const postings = {
      findBySourceExternalId: jest.fn(
        async (source: string, externalId: string) =>
          rows.find(
            (row) => row.source === source && row.external_id === externalId,
          ) ?? null,
      ),
      upsertListings: jest.fn(async (listings: JobListing[]) =>
        listings.map((job) => ({
          id: `posting-new-${job.id}`,
          first_seen_at: new Date(),
          created_at: new Date(),
          updated_at: new Date(),
          ...listingToPostingData(job, new Date())!,
        })),
      ),
    };
    const provider = {
      source: 'fixture',
      search: jest.fn(),
      getJob: jest.fn(async (id: string) =>
        id === 'fx-99' ? listing({ id: 'fx-99' }) : null,
      ),
    };
    const registry = new ProviderRegistry();
    registry.register(provider);
    setUpRegistry(registry);
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const service = new JobSearchService(
      registry,
      new DeduplicationService(),
      postings as unknown as JobPostingsService,
      {} as never,
      logger as never,
    );
    const app = await createApp(service as unknown as SearchServiceMock);
    return { app, postings, provider };
  }

  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('serves a stored posting with no provider call', async () => {
    const store = await createStoreApp([listing()]);
    app = store.app;

    const res = await request(app.getHttpServer())
      .get('/api/v1/jobs/fixture/fx-01')
      .expect(200);

    expect(res.body.job).toMatchObject({
      id: 'fx-01',
      source: 'fixture',
      description: LONG_DESCRIPTION,
      postedDate: '2026-10-01T12:00:00.000Z',
    });
    expect(store.provider.getJob).not.toHaveBeenCalled();
    expect(store.postings.upsertListings).not.toHaveBeenCalled();
  });

  it('serves a stored posting whose provider is not registered (JSearch)', async () => {
    const store = await createStoreApp([
      listing({ id: 'js-1', source: 'jsearch', sourceIds: undefined }),
    ]);
    app = store.app;

    const res = await request(app.getHttpServer())
      .get('/api/v1/jobs/jsearch/js-1')
      .expect(200);

    // A source no provider describes fails closed: no syndication.
    expect(res.body.job).toMatchObject({
      id: 'js-1',
      source: 'jsearch',
      attribution: null,
      syndicationAllowed: false,
    });
    expect(store.provider.getJob).not.toHaveBeenCalled();
  });

  it('keeps the attribution of a disabled (described) provider', async () => {
    const store = await createStoreApp(
      [
        listing({
          id: 'acme--dev',
          source: 'himalayas',
          url: 'https://himalayas.app/companies/acme/jobs/dev',
          sourceIds: undefined,
        }),
      ],
      (registry) =>
        registry.describe({
          source: 'himalayas',
          attributionName: 'Himalayas',
          syndicationAllowed: false,
          search: jest.fn(),
          getJob: jest.fn(),
        }),
    );
    app = store.app;

    const res = await request(app.getHttpServer())
      .get('/api/v1/jobs/himalayas/acme--dev')
      .expect(200);

    expect(res.body.job).toMatchObject({
      attribution: {
        name: 'Himalayas',
        url: 'https://himalayas.app/companies/acme/jobs/dev',
      },
      syndicationAllowed: false,
    });
  });

  it('answers 400 UNKNOWN_SOURCE for an unregistered source with nothing stored', async () => {
    const store = await createStoreApp([]);
    app = store.app;

    const res = await request(app.getHttpServer())
      .get('/api/v1/jobs/jsearch/js-404')
      .expect(400);

    expect(res.body.message).toMatchObject({ code: 'UNKNOWN_SOURCE' });
    expect(store.postings.findBySourceExternalId).toHaveBeenCalledWith(
      'jsearch',
      'js-404',
    );
  });

  it('calls the provider for an unknown posting and stores it', async () => {
    const store = await createStoreApp([]);
    app = store.app;

    const res = await request(app.getHttpServer())
      .get('/api/v1/jobs/fixture/fx-99')
      .expect(200);

    expect(res.body.job).toMatchObject({ id: 'fx-99', source: 'fixture' });
    expect(store.provider.getJob).toHaveBeenCalledTimes(1);
    expect(store.postings.upsertListings).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'fx-99' }),
    ]);
  });

  it('returns 404 JOB_NOT_FOUND when neither the store nor the provider knows it', async () => {
    const store = await createStoreApp([]);
    app = store.app;

    const res = await request(app.getHttpServer())
      .get('/api/v1/jobs/fixture/missing')
      .expect(404);

    expect(res.body.message).toMatchObject({ code: 'JOB_NOT_FOUND' });
    expect(store.postings.upsertListings).not.toHaveBeenCalled();
  });
});
