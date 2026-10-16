import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { CustomThrottlerGuard } from '../../common/guards/throttle.guard';
import { jobNotFoundError } from '../dto/jobs-http-errors';
import type { JobBoardFeedResponseDto } from './dto/job-board-query.dto';
import { JobBoardFeedService } from './job-board-feed.service';
import { JobBoardController } from './job-board.controller';
import {
  PUBLIC_DETAIL_CACHE_CONTROL,
  PUBLIC_SEARCH_CACHE_CONTROL,
} from './public-jobs.controller';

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
    ...overrides,
  };
}

type BoardMock = {
  getFeed: jest.Mock;
  getFacets: jest.Mock;
  getSalaryOptions: jest.Mock;
  getPosting: jest.Mock;
};

/** Same pipeline as `main.ts` (pipe options, filter, prefix) plus the global throttler guard. */
async function createApp(board: BoardMock): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ThrottlerModule.forRoot([{ name: 'long', ttl: 60_000, limit: 200 }]),
    ],
    controllers: [JobBoardController],
    providers: [
      { provide: APP_GUARD, useClass: CustomThrottlerGuard },
      { provide: JobBoardFeedService, useValue: board },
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
      getFacets: jest.fn().mockResolvedValue({ total: 0 }),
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
        '/feed?remote=true&employmentTypes=FULLTIME&seniorities=senior,mid&maxYearsExperience=3&salaryMin=50000&salaryCurrency=usd&salaryPeriod=year&salaryRequired=true&datePosted=week&hideStale=true&titleIncludes=React&excludeCompanies=Globex&eligibleCountries=AR&excludeWorldwide=false&sort=posted&page=2&limit=50&stack=true&stackKey=acme',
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
    it('takes q and where only, with the public search Cache-Control', async () => {
      const res = await get('/feed/facets?q=react&where=ar').expect(200);

      expect(res.headers['cache-control']).toBe(PUBLIC_SEARCH_CACHE_CONTROL);
      expect(board.getFacets).toHaveBeenCalledWith({
        q: ['react'],
        where: ['AR'],
      });
      await get('/feed/facets?view=all').expect(400);
      await get('/feed/facets?remote=true').expect(400);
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
