import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { CustomThrottlerGuard } from '../../common/guards/throttle.guard';
import { JwksService } from '../../auth/jwks.service';
import { jobNotFoundError, jobsHttpError } from '../dto/jobs-http-errors';
import type { JobBoardFeedResponseDto } from './dto/job-board-query.dto';
import { JobBoardFeedService } from './job-board-feed.service';
import { JobBoardSitemapService } from './job-board-sitemap.service';
import { JobBoardStatsService } from './job-board-stats.service';
import {
  BOARD_STATS_CACHE_CONTROL,
  JobBoardController,
  SITEMAP_CACHE_CONTROL,
} from './job-board.controller';
import {
  PUBLIC_DETAIL_CACHE_CONTROL,
  PUBLIC_SEARCH_CACHE_CONTROL,
  PUBLIC_SEARCH_INCOMPLETE_CACHE_CONTROL,
} from './public-jobs.controller';
import {
  JOBS_CLIENT_IP_HEADER,
  JOBS_CLIENT_UA_HEADER,
  JOBS_SSR_KEY_HEADER,
} from './public-throttle.util';

const POSTING_ID = '11111111-1111-4111-8111-111111111111';

function feedAnswer(
  overrides: Partial<JobBoardFeedResponseDto> = {},
): JobBoardFeedResponseDto {
  return {
    items: [],
    total: 0,
    page: 1,
    limit: 20,
    hasMore: false,
    search: { pending: false, degraded: false, unavailable: false },
    baseTotal: 0,
    baseCapped: false,
    ...overrides,
  };
}

type BoardMock = {
  getFeed: jest.Mock;
  getFacets: jest.Mock;
  getSalaryOptions: jest.Mock;
  getPosting: jest.Mock;
};

const STATS = {
  jobs: 21509,
  companies: 1966,
  checkedAt: '2026-10-15T20:07:00.000Z',
  computedAt: '2026-10-16T10:00:00.000Z',
};

type SitemapMock = { summary: jest.Mock; page: jest.Mock };

const SITEMAP_URLS = {
  urls: [
    {
      source: 'greenhouse',
      externalId: 'acme/4012345',
      lastModified: '2026-11-01T08:00:00.000Z',
    },
  ],
};

const sitemapMock = (): SitemapMock => ({
  summary: jest.fn().mockResolvedValue({ count: 91000, pageSize: 45000 }),
  page: jest.fn().mockResolvedValue(SITEMAP_URLS),
});

/** Same pipeline as `main.ts` (pipe options, filter, prefix) plus the global throttler guard. */
async function createApp(
  board: BoardMock,
  boardStats: { stats: jest.Mock } = {
    stats: jest.fn().mockResolvedValue(STATS),
  },
  sitemap: SitemapMock = sitemapMock(),
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ThrottlerModule.forRoot([{ name: 'long', ttl: 60_000, limit: 200 }]),
    ],
    controllers: [JobBoardController],
    providers: [
      { provide: APP_GUARD, useClass: CustomThrottlerGuard },
      // What the guard gets from the global AuthModule in the app
      { provide: JwksService, useValue: { isKnownKey: () => false } },
      { provide: ConfigService, useValue: { get: () => undefined } },
      { provide: JobBoardFeedService, useValue: board },
      { provide: JobBoardStatsService, useValue: boardStats },
      { provide: JobBoardSitemapService, useValue: sitemap },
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

describe('JobBoardController (HTTP)', () => {
  let app: INestApplication;
  let board: BoardMock;

  beforeEach(async () => {
    board = {
      getFeed: jest.fn().mockResolvedValue(feedAnswer()),
      getFacets: jest.fn().mockResolvedValue({
        facets: { total: 0 },
        search: { pending: false, degraded: false, unavailable: false },
      }),
      getSalaryOptions: jest.fn().mockResolvedValue({
        defaultCurrency: 'USD',
        currencies: ['USD'],
        suggestions: [1, 2, 3, 4, 5],
      }),
      getPosting: jest.fn().mockResolvedValue({ item: { postingId: 'x' } }),
    };
    app = await createApp(board);
  });

  afterEach(async () => {
    await app.close();
  });

  const get = (path: string) =>
    request(app.getHttpServer()).get(`/api/v1/job-board${path}`);

  describe('GET /job-board/feed', () => {
    it('answers without auth, with the public search Cache-Control and the search state', async () => {
      const res = await get('/feed').expect(200);

      expect(res.headers['cache-control']).toBe(PUBLIC_SEARCH_CACHE_CONTROL);
      expect(res.body).toEqual(feedAnswer());
      expect(res.body).not.toHaveProperty('counts');
    });

    it('reads a single q as a one-item list and drops repeats regardless of case', async () => {
      await get('/feed?q=react').expect(200);
      await get('/feed?q=%20React%20%20dev%20&q=react%20dev&q=Go').expect(200);

      expect(board.getFeed.mock.calls[0][0]).toMatchObject({ q: ['react'] });
      expect(board.getFeed.mock.calls[1][0]).toMatchObject({
        q: ['React dev', 'Go'],
      });
    });

    it('reads where as a comma list of country codes, uppercased', async () => {
      await get('/feed?where=ar,BR').expect(200);

      expect(board.getFeed.mock.calls[0][0]).toMatchObject({
        where: ['AR', 'BR'],
      });
    });

    it('passes the posting filters, sort, paging and stacks on', async () => {
      await get(
        '/feed?remote=true&employmentTypes=FULLTIME&seniorities=senior,mid&maxYearsExperience=3&salaryMin=50000&salaryCurrency=usd&salaryPeriod=year&salaryRequired=true&datePosted=week&hideStale=true&titleIncludes=React&excludeCompanies=Globex&eligibleCountries=AR&excludeWorldwide=false&includeUnknownReach=true&sort=posted&page=2&limit=50&stack=true&stackKey=acme',
      ).expect(200);

      expect(board.getFeed.mock.calls[0][0]).toEqual({
        remote: true,
        employmentTypes: ['FULLTIME'],
        seniorities: ['senior', 'mid'],
        maxYearsExperience: 3,
        salaryMin: 50000,
        salaryCurrency: 'USD',
        salaryPeriod: 'year',
        salaryRequired: true,
        datePosted: 'week',
        hideStale: true,
        titleIncludes: ['React'],
        excludeCompanies: ['Globex'],
        eligibleCountries: ['AR'],
        excludeWorldwide: false,
        includeUnknownReach: true,
        sort: 'posted',
        page: 2,
        limit: 50,
        stack: true,
        stackKey: 'acme',
      });
    });

    it.each([
      [
        '11 search words',
        `/feed?${Array.from({ length: 11 }, (_, i) => `q=word${i}`).join('&')}`,
      ],
      ['a 1-character word', '/feed?q=a'],
      ['a 201-character word', `/feed?q=${'x'.repeat(201)}`],
      ['4 countries', '/feed?where=AR,BR,CL,UY'],
      ['an unknown country', '/feed?where=XX'],
      ['view', '/feed?view=saved'],
      ['hideViewed', '/feed?hideViewed=true'],
      ['hideApplied', '/feed?hideApplied=true'],
      ['matchTiers', '/feed?matchTiers=strong'],
      ['sources', '/feed?sources=ashby'],
      ['sort=match', '/feed?sort=match'],
      ['page 51', '/feed?page=51'],
      ['limit 51', '/feed?limit=51'],
    ])(
      'answers 400 for %s, without reading the board',
      async (_label, path) => {
        const res = await get(path).expect(400);

        expect(board.getFeed).not.toHaveBeenCalled();
        expect(res.headers['cache-control']).not.toBe(
          PUBLIC_SEARCH_CACHE_CONTROL,
        );
      },
    );

    it('accepts 10 words and 3 countries', async () => {
      const words = Array.from({ length: 10 }, (_, i) => `q=word${i}`);
      await get(`/feed?${words.join('&')}&where=AR,BR,CL`).expect(200);

      expect(board.getFeed.mock.calls[0][0].q).toHaveLength(10);
    });
  });

  describe('GET /job-board/feed/facets', () => {
    it('takes q, where and remote only, with the public search Cache-Control', async () => {
      const res = await get('/feed/facets?q=react&where=ar&remote=true').expect(
        200,
      );

      expect(res.headers['cache-control']).toBe(PUBLIC_SEARCH_CACHE_CONTROL);
      expect(res.body).toEqual({ total: 0 });
      expect(board.getFacets).toHaveBeenCalledWith(
        { q: ['react'], where: ['AR'], remote: true },
        undefined,
      );
      await get('/feed/facets?view=all').expect(400);
      await get('/feed/facets?employmentTypes=FULLTIME').expect(400);
      await get('/feed/facets?remote=maybe').expect(400);
    });
  });

  describe('a search', () => {
    afterEach(() => {
      delete process.env.JOBS_SSR_SHARED_KEY;
    });

    it('is never cached while job sites are still being asked', async () => {
      const pending = feedAnswer({
        search: { pending: true, degraded: false, unavailable: false },
      });
      board.getFeed.mockResolvedValue(pending);
      board.getFacets.mockResolvedValue({
        facets: { total: 0 },
        search: pending.search,
      });

      const feed = await get('/feed?q=react').expect(200);
      const facets = await get('/feed/facets?q=react').expect(200);

      expect(feed.headers['cache-control']).toBe('no-store');
      expect(feed.body.search).toEqual(pending.search);
      expect(facets.headers['cache-control']).toBe('no-store');
      expect(facets.body).toEqual({ total: 0 });
    });

    it.each([
      ['degraded', { pending: false, degraded: true, unavailable: false }],
      ['unavailable', { pending: false, degraded: true, unavailable: true }],
    ])('is cached briefly when %s', async (_label, state) => {
      board.getFeed.mockResolvedValue(feedAnswer({ search: state }));

      const feed = await get('/feed?q=react').expect(200);

      expect(feed.headers['cache-control']).toBe(
        PUBLIC_SEARCH_INCOMPLETE_CACHE_CONTROL,
      );
    });

    it('passes the visitor the SSR server forwards, only with its key', async () => {
      process.env.JOBS_SSR_SHARED_KEY = 'ssr-secret';
      const visitor = {
        [JOBS_CLIENT_IP_HEADER]: '198.51.100.9',
        [JOBS_CLIENT_UA_HEADER]: 'Mozilla/5.0 (visitor)',
      };

      await get('/feed?q=react')
        .set({ ...visitor, [JOBS_SSR_KEY_HEADER]: 'ssr-secret' })
        .expect(200);
      await get('/feed/facets?q=react')
        .set({ ...visitor, [JOBS_SSR_KEY_HEADER]: 'ssr-secret' })
        .expect(200);
      await get('/feed?q=react')
        .set({ ...visitor, [JOBS_SSR_KEY_HEADER]: 'wrong' })
        .expect(200);

      const expected = {
        ip: '198.51.100.9',
        userAgent: 'Mozilla/5.0 (visitor)',
      };
      expect(board.getFeed.mock.calls[0][1]).toEqual(expected);
      expect(board.getFacets.mock.calls[0][1]).toEqual(expected);
      // A visitor forwarded with a wrong key: no end user, not supertest's
      // own address either.
      expect(board.getFeed.mock.calls[1][1]).toBeUndefined();
    });
  });

  describe('GET /job-board/stats', () => {
    it('answers the numbers without auth, cached for minutes', async () => {
      const res = await get('/stats').expect(200);

      expect(res.body).toEqual(STATS);
      expect(res.headers['cache-control']).toBe(BOARD_STATS_CACHE_CONTROL);
      expect(BOARD_STATS_CACHE_CONTROL).toBe(
        'public, max-age=300, s-maxage=600, stale-while-revalidate=1800',
      );
    });

    it('answers 503 STATS_UNAVAILABLE without a public Cache-Control', async () => {
      await app.close();
      app = await createApp(board, {
        stats: jest
          .fn()
          .mockRejectedValue(
            jobsHttpError(
              'STATS_UNAVAILABLE',
              HttpStatus.SERVICE_UNAVAILABLE,
              'The job board numbers are not available right now.',
            ),
          ),
      });

      const res = await get('/stats').expect(503);

      expect(res.body.message).toMatchObject({ code: 'STATS_UNAVAILABLE' });
      expect(res.headers['cache-control']).not.toBe(BOARD_STATS_CACHE_CONTROL);
    });

    it('ignores a query string: the numbers are about the whole board', async () => {
      const res = await get('/stats?q=react').expect(200);

      expect(res.body).toEqual(STATS);
    });
  });

  describe('GET /job-board/sitemap and /job-board/sitemap/:page', () => {
    let sitemap: SitemapMock;
    /** A request from the SSR server, with its key. */
    const ssrGet = (path: string) =>
      get(path).set(JOBS_SSR_KEY_HEADER, 'ssr-secret');

    beforeEach(async () => {
      process.env.JOBS_SSR_SHARED_KEY = 'ssr-secret';
      await app.close();
      sitemap = sitemapMock();
      app = await createApp(board, undefined, sitemap);
    });

    afterEach(() => {
      delete process.env.JOBS_SSR_SHARED_KEY;
    });

    it('answers the SSR server the count and page size, kept by no shared cache', async () => {
      const res = await ssrGet('/sitemap').expect(200);

      expect(res.body).toEqual({ count: 91000, pageSize: 45000 });
      expect(res.headers['cache-control']).toBe(SITEMAP_CACHE_CONTROL);
      expect(SITEMAP_CACHE_CONTROL).toMatch(/^private,/);
    });

    it("answers the SSR server one page's job pages, kept by no shared cache", async () => {
      const res = await ssrGet('/sitemap/1').expect(200);

      expect(res.body).toEqual(SITEMAP_URLS);
      expect(sitemap.page).toHaveBeenCalledWith(1);
      expect(res.headers['cache-control']).toBe(SITEMAP_CACHE_CONTROL);
    });

    it.each([
      ['no key', undefined],
      ['a wrong key', 'wrong'],
    ])(
      'answers 403 to a request with %s, reading nothing',
      async (_label, key) => {
        for (const path of ['/sitemap', '/sitemap/0']) {
          const request = get(path);
          const res = await (
            key ? request.set(JOBS_SSR_KEY_HEADER, key) : request
          ).expect(403);
          expect(res.headers['cache-control']).not.toBe(SITEMAP_CACHE_CONTROL);
        }

        expect(sitemap.summary).not.toHaveBeenCalled();
        expect(sitemap.page).not.toHaveBeenCalled();
      },
    );

    it('answers 403 to everyone when no SSR key is configured', async () => {
      delete process.env.JOBS_SSR_SHARED_KEY;

      await ssrGet('/sitemap').expect(403);
    });

    it.each(['x', '1.5', '2a'])(
      'answers 400 for the page %s, asking nothing',
      async (page) => {
        await ssrGet(`/sitemap/${page}`).expect(400);

        expect(sitemap.page).not.toHaveBeenCalled();
      },
    );

    it('answers a failure without the sitemap Cache-Control', async () => {
      sitemap.page.mockRejectedValue(new Error('database down'));

      const res = await ssrGet('/sitemap/0').expect(500);

      expect(res.headers['cache-control']).not.toBe(SITEMAP_CACHE_CONTROL);
    });

    it('never rate limits the SSR server', async () => {
      for (let i = 0; i < 65; i++) {
        await ssrGet('/sitemap/0').expect(200);
      }
      await ssrGet('/sitemap').expect(200);
    });
  });

  describe('GET /job-board/salary-options', () => {
    it('takes currency, period and where', async () => {
      const res = await get(
        '/salary-options?currency=ars&period=month&where=AR,BR',
      ).expect(200);

      expect(res.headers['cache-control']).toBe(PUBLIC_SEARCH_CACHE_CONTROL);
      expect(board.getSalaryOptions).toHaveBeenCalledWith({
        currency: 'ARS',
        period: 'month',
        where: ['AR', 'BR'],
      });
      await get('/salary-options?q=react').expect(400);
    });
  });

  describe('GET /job-board/postings/:postingId', () => {
    it('answers the posting with the detail Cache-Control', async () => {
      const res = await get(`/postings/${POSTING_ID}`).expect(200);

      expect(res.headers['cache-control']).toBe(PUBLIC_DETAIL_CACHE_CONTROL);
      expect(board.getPosting).toHaveBeenCalledWith(POSTING_ID);
    });

    it('answers 404 JOB_NOT_FOUND without a public Cache-Control', async () => {
      board.getPosting.mockRejectedValue(jobNotFoundError());

      const res = await get(`/postings/${POSTING_ID}`).expect(404);

      expect(res.body.message).toMatchObject({ code: 'JOB_NOT_FOUND' });
      expect(res.headers['cache-control']).not.toBe(
        PUBLIC_DETAIL_CACHE_CONTROL,
      );
    });

    it('answers 400 for an id that is not a UUID', async () => {
      await get('/postings/not-a-uuid').expect(400);

      expect(board.getPosting).not.toHaveBeenCalled();
    });
  });

  describe('rate limit (60/min per tracked client, per route)', () => {
    it('answers the 61st feed request from one client with 429, and counts each route apart', async () => {
      for (let i = 0; i < 60; i++) {
        await get('/feed').expect(200);
      }

      await get('/feed').expect(429);
      await get('/feed/facets').expect(200);
    });
  });
});
