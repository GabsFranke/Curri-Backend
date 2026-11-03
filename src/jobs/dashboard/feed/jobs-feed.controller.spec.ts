import { SalaryOptionsService } from './salary-options.service';
import { JobCacheService } from '../../shared/cache/job-cache.service';
import { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import { INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { PassportModule, PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { sign } from 'jsonwebtoken';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { CvService } from '../../../cv/cv.service';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { ProviderRegistry } from '../../shared/providers/provider-registry';
import { JobSearchService } from '../../shared/services/job-search.service';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import { JobsUserStateService } from '../jobs-user-state.service';
import { BoardImportService } from './board-import.service';
import { termsPattern } from './feed-query.builder';
import { JobFeedService } from './job-feed.service';
import { JobStatesService } from './job-states.service';
import { JobTailorService } from './job-tailor.service';
import { JobsFeedController } from './jobs-feed.controller';
import { JobsStatusService } from './jobs-status.service';

const TEST_JWT_SECRET = 'jobs-feed-controller-spec';
const USER = 'auth0|user-1';
const OTHER_USER = 'auth0|user-2';
const POSTING = '11111111-1111-4111-8111-111111111111';
const FOREIGN_POSTING = '22222222-2222-4222-8222-222222222222';
const TEMPLATE = '3f1d2c4b-5a69-4788-9abc-def012345678';
const TAILORED_CV = '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b';
const BASE = '/api/v1/dashboard/jobs';
const DAY = 24 * 60 * 60 * 1000;

/**
 * Stands in for the Auth0 `JwtStrategy` under the same 'jwt' name, so the
 * controller's real `AuthGuard('jwt')` runs unmodified.
 */
@Injectable()
class TestJwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: TEST_JWT_SECRET,
    });
  }

  validate(payload: { sub: string }): { auth0_user_id: string } {
    return { auth0_user_id: payload.sub };
  }
}

const ROUTES: Array<[method: 'get' | 'post' | 'put' | 'delete', path: string]> =
  [
    ['get', `${BASE}/search-status`],
    ['get', `${BASE}/feed`],
    ['post', `${BASE}/feed/board-import`],
    ['get', `${BASE}/feed/facets`],
    ['get', `${BASE}/salary-options`],
    ['get', `${BASE}/postings/${POSTING}`],
    ['post', `${BASE}/postings/${POSTING}/seen`],
    ['post', `${BASE}/postings/${POSTING}/save`],
    ['delete', `${BASE}/postings/${POSTING}/save`],
    ['post', `${BASE}/postings/${POSTING}/hide`],
    ['delete', `${BASE}/postings/${POSTING}/hide`],
    ['post', `${BASE}/postings/${POSTING}/applied`],
    ['delete', `${BASE}/postings/${POSTING}/applied`],
    ['put', `${BASE}/postings/${POSTING}/description`],
    ['delete', `${BASE}/postings/${POSTING}/description`],
    ['post', `${BASE}/postings/${POSTING}/tailor`],
  ];

type Row = Record<string, unknown> & {
  auth0_user_id: string;
  posting_id: string;
};
type Where = Record<string, unknown>;

/** `where` matching for the shapes the feed services send. */
function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') {
      return (condition as Where[]).some((branch) => matches(row, branch));
    }
    const value = row[key];
    if (condition === null) return value === null;
    if (condition instanceof Date) {
      return value instanceof Date && value.getTime() === condition.getTime();
    }
    if (typeof condition === 'object') {
      if ('not' in condition) return value !== null;
      if ('lt' in condition) {
        return value instanceof Date && value < (condition as { lt: Date }).lt;
      }
    }
    return value === condition;
  });
}

function stateRow(userId: string, postingId: string): Row {
  const now = Date.now();
  return {
    id: `state-${postingId}`,
    auth0_user_id: userId,
    posting_id: postingId,
    first_found_at: new Date(now - DAY),
    last_found_at: new Date(now - DAY),
    last_run_id: 'run-1',
    relevance_rank: 0,
    seen_at: null,
    saved_at: null,
    hidden_at: null,
    applied_at: null,
    tailored_cv_id: null,
    tailor_started_at: null,
    match_overall: null,
    match_tier: null,
    match_score: null,
    match_scored_at: null,
    match_profile_fingerprint: null,
    match_content_hash: null,
    custom_description: null,
    custom_description_updated_at: null,
    created_at: new Date(now - DAY),
    updated_at: new Date(now - DAY),
    posting: {
      id: postingId,
      source: 'fixture',
      external_id: 'fx-01',
      title: 'Frontend Engineer',
      company: 'Quillberry',
      description: 'Build the design system.',
      url: 'https://jobs.example.com/fx-01',
      location: 'Remote',
      is_remote: true,
      employment_type: null,
      salary_min: null,
      salary_max: 120000,
      salary_currency: 'USD',
      salary_min_usd: null,
      salary_max_usd: 120000,
      salary_period: null,
      posted_at: new Date(now - 2 * DAY),
      country: null,
      location_restrictions: [],
      timezone_restrictions: [],
      remote_scope: 'worldwide',
      expires_at: null,
      content_hash: 'hash-1',
      first_seen_at: new Date(now - 2 * DAY),
      last_seen_at: new Date(now - DAY),
      created_at: new Date(now - 2 * DAY),
      updated_at: new Date(now - DAY),
    },
  };
}

describe('JobsFeedController (HTTP)', () => {
  let app: INestApplication;
  let rows: Row[];
  let prisma: {
    userJobState: {
      findMany: jest.Mock;
      count: jest.Mock;
      findUnique: jest.Mock;
      updateMany: jest.Mock;
      deleteMany: jest.Mock;
    };
    cvMetadata: { findMany: jest.Mock; count: jest.Mock; findFirst: jest.Mock };
    template: { findFirst: jest.Mock };
    savedJobSearch: { count: jest.Mock };
    jobSearchRun: { findFirst: jest.Mock };
    jobsUserSettings: { findUnique: jest.Mock };
    currencyRate: { findMany: jest.Mock };
    jobRequirementsCache: { findUnique: jest.Mock };
    $queryRaw: jest.Mock;
  };
  let cv: { createCvDraft: jest.Mock; patchCvMetadata: jest.Mock };
  const boardImport = { importBoard: jest.fn() };
  const token = sign({ sub: USER }, TEST_JWT_SECRET);
  const auth = { Authorization: `Bearer ${token}` };

  const findRow = (userId: string, postingId: string): Row | undefined =>
    rows.find(
      (row) => row.auth0_user_id === userId && row.posting_id === postingId,
    );

  beforeAll(async () => {
    prisma = {
      userJobState: {
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
        // Unsaving a pasted posting deletes its row; the fixtures are found.
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      cvMetadata: {
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
      },
      template: { findFirst: jest.fn() },
      savedJobSearch: { count: jest.fn() },
      jobSearchRun: { findFirst: jest.fn() },
      jobsUserSettings: { findUnique: jest.fn() },
      currencyRate: { findMany: jest.fn() },
      jobRequirementsCache: { findUnique: jest.fn() },
      $queryRaw: jest.fn(),
    };
    cv = { createCvDraft: jest.fn(), patchCvMetadata: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule],
      controllers: [JobsFeedController],
      providers: [
        TestJwtStrategy,
        JobsStatusService,
        JobFeedService,
        JobStatesService,
        JobTailorService,
        SalaryOptionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: CvService, useValue: cv },
        { provide: BoardImportService, useValue: boardImport },
        { provide: LoggerService, useValue: { warn: jest.fn() } },
        {
          provide: ProfileFingerprintService,
          useValue: { compute: jest.fn().mockResolvedValue('fp-1') },
        },
        {
          provide: JobsUserStateService,
          useValue: {
            freeScoresLeft: jest.fn().mockResolvedValue(25),
            countFilledSections: jest.fn().mockResolvedValue(3),
            activeRuns: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: JobCacheService,
          useValue: { getByHashes: jest.fn().mockResolvedValue(new Map()) },
        },
        {
          provide: JobSearchService,
          useValue: { getRegisteredSources: () => ['fixture'] },
        },
        // The real services, on the stored rates of the prisma mock.
        ExchangeRatesService,
        FeedWhereResolver,
        {
          provide: ProviderRegistry,
          useValue: {
            getListingTerms: () => ({
              attributionName: null,
              syndicationAllowed: true,
            }),
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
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
  });

  beforeEach(() => {
    rows = [stateRow(USER, POSTING), stateRow(OTHER_USER, FOREIGN_POSTING)];

    prisma.userJobState.findMany.mockImplementation(() =>
      Promise.resolve(rows.filter((row) => row.auth0_user_id === USER)),
    );
    prisma.userJobState.count.mockResolvedValue(1);
    prisma.userJobState.findUnique.mockImplementation(
      ({
        where,
      }: {
        where: {
          auth0_user_id_posting_id: {
            auth0_user_id: string;
            posting_id: string;
          };
        };
      }) => {
        const key = where.auth0_user_id_posting_id;
        return Promise.resolve(
          findRow(key.auth0_user_id, key.posting_id) ?? null,
        );
      },
    );
    prisma.userJobState.updateMany.mockImplementation(
      ({ where, data }: { where: Where; data: Where }) => {
        const hit = rows.filter((row) => matches(row, where));
        hit.forEach((row) => Object.assign(row, data));
        return Promise.resolve({ count: hit.length });
      },
    );
    prisma.cvMetadata.findMany.mockResolvedValue([]);
    prisma.cvMetadata.count.mockResolvedValue(0);
    prisma.cvMetadata.findFirst.mockImplementation(
      ({ where }: { where: { id: string; auth0_user_id: string } }) =>
        Promise.resolve(
          where.id === TAILORED_CV && where.auth0_user_id === USER
            ? { id: TAILORED_CV, cv_name: 'Tailored' }
            : null,
        ),
    );
    prisma.template.findFirst.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === TEMPLATE ? { id: TEMPLATE } : null),
    );
    prisma.savedJobSearch.count.mockResolvedValue(2);
    prisma.jobSearchRun.findFirst.mockResolvedValue(null);
    prisma.jobsUserSettings.findUnique.mockResolvedValue({
      draft_locations: ['AR', 'BR'],
    });
    prisma.currencyRate.findMany.mockResolvedValue(
      Object.entries({
        EUR: 1 / 0.85,
        ARS: 1 / 1500,
        USD: 1,
        BRL: 1 / 5,
        KWD: 1 / 0.3,
      }).map(([code, usdPerUnit]) => ({
        code,
        usd_per_unit: usdPerUnit,
        source_updated_at: null,
        fetched_at: new Date('2026-10-09T00:05:00Z'),
      })),
    );
    prisma.$queryRaw.mockResolvedValue([{ posting_id: POSTING }]);
    prisma.jobRequirementsCache.findUnique.mockResolvedValue(null);
    cv.createCvDraft.mockResolvedValue({
      success: true,
      data: { id: 'cv-new', cv_name: 'Frontend Engineer at Quillberry' },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  /**
   * The free-text filters' raw queries, made with a built query; the seen
   * rule's board read is a tagged template (its first argument an array).
   */
  const termQueries = () =>
    prisma.$queryRaw.mock.calls.filter(([sql]) => !Array.isArray(sql));

  const expectNoDatabaseAccess = (): void => {
    const { $queryRaw, ...models } = prisma;
    expect($queryRaw).not.toHaveBeenCalled();
    for (const model of Object.values(models)) {
      for (const method of Object.values(model)) {
        expect(method).not.toHaveBeenCalled();
      }
    }
  };

  describe('without a valid JWT', () => {
    it.each(ROUTES)('%s %s returns 401', async (method, path) => {
      await request(app.getHttpServer())[method](path).send({}).expect(401);
      expectNoDatabaseAccess();
    });

    it.each(ROUTES)(
      '%s %s returns 401 for a forged token',
      async (method, path) => {
        const forged = sign({ sub: USER }, 'some-other-secret');
        await request(app.getHttpServer())
          [method](path)
          .set('Authorization', `Bearer ${forged}`)
          .send({})
          .expect(401);
        expectNoDatabaseAccess();
      },
    );
  });

  describe('GET search-status', () => {
    it('reads the status of the token user', async () => {
      const response = await request(app.getHttpServer())
        .get(`${BASE}/search-status`)
        .set(auth)
        .expect(200);

      expect(response.body).toMatchObject({
        freeScoresLeft: 25,
        freeScoresTotal: 25,
        freeMatchAvailable: true,
        freeMatchUsed: false,
        profileSectionsRequired: 1,
        savedSearchesCount: 2,
        hasPreviousSearch: false,
        lastCompletedRun: null,
        providers: ['fixture'],
      });
      expect(prisma.savedJobSearch.count).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
      });
    });
  });

  describe('POST feed/board-import', () => {
    beforeEach(() => {
      boardImport.importBoard.mockReset();
      boardImport.importBoard.mockResolvedValue({ added: 12 });
    });

    it('brings the latest jobs in with an empty body', async () => {
      const response = await request(app.getHttpServer())
        .post(`${BASE}/feed/board-import`)
        .set(auth)
        .send({})
        .expect(200);

      expect(response.body).toEqual({ added: 12 });
      // A loopback request has no end user for the job sites (searchClientOf).
      expect(boardImport.importBoard).toHaveBeenCalledWith(USER, {}, undefined);
    });

    it('cleans the words and Location and passes the flat filters', async () => {
      await request(app.getHttpServer())
        .post(`${BASE}/feed/board-import`)
        .set(auth)
        .send({
          q: ['  React   developer ', 'react developer'],
          where: ['ar', ' BR '],
          remote: true,
          employmentTypes: ['FULLTIME'],
          salaryMin: 100_000,
          titleExcludes: ['Senior'],
        })
        .expect(200);

      expect(boardImport.importBoard).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({
          q: ['React developer'],
          where: ['AR', 'BR'],
          remote: true,
          employmentTypes: ['FULLTIME'],
          salaryMin: 100_000,
          titleExcludes: ['Senior'],
        }),
        undefined,
      );
    });

    it.each([
      ['an unknown country', { where: ['XX'] }],
      ['more than 3 countries', { where: ['AR', 'BR', 'CL', 'UY'] }],
      ['a word over 200 chars', { q: ['x'.repeat(201)] }],
      [
        'more than 10 words',
        { q: Array.from({ length: 11 }, (_, i) => `word ${i}`) },
      ],
      ['an unknown employment type', { employmentTypes: ['NOPE'] }],
      ['the nested filters of an older shape', { filters: { remote: true } }],
      ['hideViewed, which the board has none of', { hideViewed: true }],
      ['matchTiers, which the board has none of', { matchTiers: ['strong'] }],
      ['sources, which the board has none of', { sources: ['remotive'] }],
      ['an unknown key', { userId: OTHER_USER }],
    ])('answers 400 for %s', async (_name, body) => {
      await request(app.getHttpServer())
        .post(`${BASE}/feed/board-import`)
        .set(auth)
        .send(body)
        .expect(400);
      expect(boardImport.importBoard).not.toHaveBeenCalled();
    });
  });

  describe('GET feed', () => {
    it('applies the defaults: view all, the 60-day date rule, sort found, page 1 of 20', async () => {
      const response = await request(app.getHttpServer())
        .get(`${BASE}/feed`)
        .set(auth)
        .expect(200);

      const args = prisma.userJobState.findMany.mock.calls[0][0];
      expect(args.where.auth0_user_id).toBe(USER);
      expect(args.where.AND[0]).toEqual({ hidden_at: null, applied_at: null });
      expect(args.where.AND).toHaveLength(2);
      expect(args.orderBy[0]).toEqual({ first_found_at: 'desc' });
      expect(args).toMatchObject({ skip: 0, take: 20 });
      expect(response.body).toMatchObject({
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
        counts: { new: 0, saved: 1, applied: 1, hidden: 1 },
      });
      expect(response.body.items).toEqual([
        expect.objectContaining({
          postingId: POSTING,
          isNew: false,
          isStale: false,
          match: null,
          scoreOutdated: false,
        }),
      ]);
      expect(response.body).not.toHaveProperty('success');
    });

    it('parses the structured filters, the view, the sort and the paging', async () => {
      await request(app.getHttpServer())
        .get(`${BASE}/feed`)
        .query({
          view: 'saved',
          sort: 'posted',
          page: '3',
          limit: '10',
          remote: 'false',
          salaryMin: '50000',
          sources: 'jsearch, fixture',
          matchTiers: 'strong,unscored',
          datePosted: 'any',
          employmentTypes: 'FULLTIME,CONTRACTOR',
          seniorities: 'senior',
          maxYearsExperience: '4',
          salaryRequired: 'true',
        })
        .set(auth)
        .expect(200);

      expect(termQueries()).toEqual([]);
      const args = prisma.userJobState.findMany.mock.calls[0][0];
      expect(args.where).toEqual({
        auth0_user_id: USER,
        // Pasted postings are not Jobs For You jobs.
        posting: { source: { not: 'manual' } },
        AND: [
          { saved_at: { not: null } },
          { posting: { is_remote: false } },
          {
            posting: {
              employment_type: { in: ['FULLTIME', 'CONTRACTOR'] },
            },
          },
          { posting: { seniority: { in: ['senior'] } } },
          {
            posting: {
              OR: [
                { min_years_experience: null },
                { min_years_experience: { lte: 4 } },
              ],
            },
          },
          {
            posting: {
              OR: [
                { salary_max_usd: { gte: 50000 } },
                { salary_max_usd: null, salary_min_usd: { gte: 50000 } },
                { salary_max_usd: null, salary_min_usd: null },
              ],
            },
          },
          {
            posting: {
              OR: [
                { salary_min: { not: null } },
                { salary_max: { not: null } },
              ],
            },
          },
          { posting: { source: { in: ['jsearch', 'fixture'] } } },
          {
            OR: [{ match_tier: { in: ['strong'] } }, { match_tier: null }],
          },
        ],
      });
      expect(args.orderBy).toEqual([
        { posting: { posted_at: { sort: 'desc', nulls: 'last' } } },
        { first_found_at: 'desc' },
        { id: 'asc' },
      ]);
      expect(args).toMatchObject({ skip: 20, take: 10 });
    });

    it('parses eligibleCountries as a comma list and excludeWorldwide', async () => {
      await request(app.getHttpServer())
        .get(`${BASE}/feed`)
        .query({ eligibleCountries: 'ar, BR,AR', excludeWorldwide: 'true' })
        .set(auth)
        .expect(200);

      const args = prisma.userJobState.findMany.mock.calls[0][0];
      expect(args.where.AND).toContainEqual({
        posting: {
          OR: [
            {
              remote_scope: 'restricted',
              location_restrictions: { hasSome: ['AR', 'BR'] },
            },
            { remote_scope: null, country: { in: ['AR', 'BR'] } },
          ],
        },
      });
    });

    it('parses includeUnknownReach into the eligibility condition', async () => {
      await request(app.getHttpServer())
        .get(`${BASE}/feed`)
        .query({ eligibleCountries: 'ar', includeUnknownReach: 'true' })
        .set(auth)
        .expect(200);

      const args = prisma.userJobState.findMany.mock.calls[0][0];
      expect(args.where.AND).toContainEqual({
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

    it.each([
      ['an unknown country', { eligibleCountries: 'AR,ZZ' }],
      ['a country name', { eligibleCountries: 'Argentina' }],
      ['an excludeWorldwide that is not true/false', { excludeWorldwide: '1' }],
      [
        'an includeUnknownReach that is not true/false',
        { includeUnknownReach: '1' },
      ],
    ])('answers 400 for %s', async (_label, query) => {
      await request(app.getHttpServer())
        .get(`${BASE}/feed`)
        .query(query)
        .set(auth)
        .expect(400);
    });

    it.each(['match', 'relevance'])(
      'sort=%s reaches the query',
      async (sort) => {
        await request(app.getHttpServer())
          .get(`${BASE}/feed`)
          .query({ sort })
          .set(auth)
          .expect(200);

        const { orderBy } = prisma.userJobState.findMany.mock.calls[0][0];
        expect(orderBy).toHaveLength(3);
        expect(Object.keys(orderBy[0])[0]).toBe(
          sort === 'match' ? 'match_overall' : 'last_found_at',
        );
      },
    );

    it('reads repeated free-text keys as lists, a single key as a one-item list, never splitting commas', async () => {
      const getFeed = jest.spyOn(app.get(JobFeedService), 'getFeed');

      await request(app.getHttpServer())
        .get(
          `${BASE}/feed?titleExcludes=Senior&titleExcludes=Lead` +
            '&titleExcludes=%20senior%20&companies=Acme%2C%20Inc.' +
            '&locations=S%C3%A3o%20Paulo&keywordIncludes=c%2B%2B' +
            '&keywordIncludes=.net&employmentTypes=FULLTIME,INTERN',
        )
        .set(auth)
        .expect(200);

      expect(getFeed).toHaveBeenCalledWith(USER, {
        titleExcludes: ['Senior', 'Lead'],
        companies: ['Acme, Inc.'],
        locations: ['São Paulo'],
        keywordIncludes: ['c++', '.net'],
        employmentTypes: ['FULLTIME', 'INTERN'],
      });
      expect(termQueries()).toHaveLength(1);
      expect(termQueries()[0][0].values).toEqual([
        USER,
        expect.any(Date),
        termsPattern(['Senior', 'Lead']),
        termsPattern(['c++', '.net']),
        termsPattern(['c++', '.net']),
        termsPattern(['Acme, Inc.']),
        termsPattern(['São Paulo']),
      ]);
      const { where } = prisma.userJobState.findMany.mock.calls[0][0];
      expect(where.AND).toContainEqual({ posting_id: { in: [POSTING] } });
      getFeed.mockRestore();
    });

    it('cleans control characters out of free-text terms', async () => {
      const getFeed = jest.spyOn(app.get(JobFeedService), 'getFeed');

      await request(app.getHttpServer())
        .get(`${BASE}/feed?companies=Acme%00Corp&titleIncludes=Go%7F`)
        .set(auth)
        .expect(200);

      expect(getFeed).toHaveBeenCalledWith(USER, {
        companies: ['Acme Corp'],
        titleIncludes: ['Go'],
      });
      expect(prisma.$queryRaw.mock.calls[0][0].values).toEqual([
        USER,
        expect.any(Date),
        termsPattern(['Go']),
        termsPattern(['Acme Corp']),
      ]);
      getFeed.mockRestore();
    });

    it('converts salaryMin in another currency and per month to annual USD', async () => {
      await request(app.getHttpServer())
        .get(
          `${BASE}/feed?salaryMin=2000000&salaryCurrency=ars&salaryPeriod=month`,
        )
        .set(auth)
        .expect(200);

      const [{ where }] = prisma.userJobState.findMany.mock.calls[0] as [
        { where: unknown },
      ];
      expect(JSON.stringify(where)).toContain(
        '{"salary_max_usd":{"gte":16000}}',
      );
    });

    it('caps a converted salaryMin above any integer instead of failing', async () => {
      // KWD 60,000,000 a month is USD 2.4 billion a year.
      await request(app.getHttpServer())
        .get(
          `${BASE}/feed?salaryMin=60000000&salaryCurrency=KWD&salaryPeriod=month`,
        )
        .set(auth)
        .expect(200);

      const [{ where }] = prisma.userJobState.findMany.mock.calls[0] as [
        { where: unknown },
      ];
      expect(JSON.stringify(where)).toContain(
        '{"salary_max_usd":{"gte":2147483647}}',
      );
    });

    it.each([
      ['salaryCurrency=ZZZ', 'UNKNOWN_CURRENCY'],
      ['salaryMin=100&salaryCurrency=ZZZ', 'UNKNOWN_CURRENCY'],
    ])('answers 400 %s with %s', async (query, code) => {
      const response = await request(app.getHttpServer())
        .get(`${BASE}/feed?${query}`)
        .set(auth)
        .expect(400);

      expect(response.body.message).toMatchObject({ code });
    });

    it.each(['salaryCurrency=US', 'salaryCurrency=US1', 'salaryPeriod=week'])(
      'answers 400 for the malformed %s',
      async (query) => {
        await request(app.getHttpServer())
          .get(`${BASE}/feed?${query}`)
          .set(auth)
          .expect(400);
        expect(prisma.userJobState.findMany).not.toHaveBeenCalled();
      },
    );

    it('reads empty integer keys as absent, not 0', async () => {
      const getFeed = jest.spyOn(app.get(JobFeedService), 'getFeed');

      await request(app.getHttpServer())
        .get(`${BASE}/feed?maxYearsExperience=&salaryMin=`)
        .set(auth)
        .expect(200);

      expect(getFeed).toHaveBeenCalledWith(USER, {});
      const { where } = prisma.userJobState.findMany.mock.calls[0][0];
      expect(JSON.stringify(where)).not.toMatch(/min_years|salary/);
      getFeed.mockRestore();
    });

    it('parses the boolean exclusions for view all (hideApplied is accepted and changes nothing)', async () => {
      await request(app.getHttpServer())
        .get(`${BASE}/feed`)
        .query({
          hideStale: 'true',
          hideViewed: 'true',
          hideApplied: 'true',
          datePosted: 'week',
        })
        .set(auth)
        .expect(200);

      const { where } = prisma.userJobState.findMany.mock.calls[0][0];
      expect(where.AND).toEqual([
        { hidden_at: null, applied_at: null },
        { posting: { posted_at: { gte: expect.any(Date) } } },
        {
          posting: {
            AND: [
              {
                OR: [
                  { posted_at: null },
                  { posted_at: { gte: expect.any(Date) } },
                ],
              },
              {
                OR: [
                  { expires_at: null },
                  { expires_at: { gte: expect.any(Date) } },
                ],
              },
            ],
          },
        },
        { seen_at: null },
      ]);
    });

    it.each([
      ['page above 50', { page: '51' }],
      ['page 0', { page: '0' }],
      ['limit above 50', { limit: '51' }],
      ['an unknown view', { view: 'archived' }],
      ['an unknown sort', { sort: 'salary' }],
      ['the removed age key', { age: 'all' }],
      ['the removed matchTier key', { matchTier: 'strong' }],
      ['an unknown match tier', { matchTiers: 'strong,great' }],
      ['an unknown date window', { datePosted: 'year' }],
      ['an unknown employment type', { employmentTypes: 'FULLTIME,TEMP' }],
      ['an unknown seniority', { seniorities: 'guru' }],
      ['more than 20 years', { maxYearsExperience: '21' }],
      ['a fractional years value', { maxYearsExperience: '2.5' }],
      ['a remote flag that is not true/false', { remote: 'yes' }],
      ['a hideStale flag that is not true/false', { hideStale: '1' }],
      ['a negative salary', { salaryMin: '-1' }],
      ['a salary above 1e12', { salaryMin: '1000000000001' }],
      ['an invalid source id', { sources: 'JSearch' }],
      ['more than 10 sources', { sources: 'a,b,c,d,e,f,g,h,i,j,k' }],
      ['a blank term', { titleIncludes: '   ' }],
      ['a term of control characters only', { titleIncludes: '\u0000' }],
      ['a term over 60 chars', { companies: 'x'.repeat(61) }],
      ['an unknown key (no user id override)', { auth0_user_id: OTHER_USER }],
    ])('answers 400 for %s', async (_label, query) => {
      await request(app.getHttpServer())
        .get(`${BASE}/feed`)
        .query(query)
        .set(auth)
        .expect(400);
      expect(prisma.userJobState.findMany).not.toHaveBeenCalled();
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('answers 400 for more than 20 distinct terms in one list', async () => {
      const terms = Array.from({ length: 21 }, (_v, i) => `locations=city${i}`);
      await request(app.getHttpServer())
        .get(`${BASE}/feed?${terms.join('&')}`)
        .set(auth)
        .expect(400);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
  });

  describe('GET feed/facets', () => {
    it('counts the rows of view all of the token user by default', async () => {
      const response = await request(app.getHttpServer())
        .get(`${BASE}/feed/facets`)
        .set(auth)
        .expect(200);

      const args = prisma.userJobState.findMany.mock.calls[0][0];
      expect(args.where).toEqual({
        auth0_user_id: USER,
        posting: { source: { not: 'manual' } },
        hidden_at: null,
        applied_at: null,
      });
      expect(response.body).toEqual({
        total: 1,
        workplace: { remote: 1, onsite: 0 },
        employmentTypes: { FULLTIME: 0, PARTTIME: 0, CONTRACTOR: 0, INTERN: 0 },
        seniorities: {
          intern: 0,
          entry: 0,
          mid: 1,
          senior: 0,
          lead: 0,
          director: 0,
        },
        withSalary: 1,
        matchTiers: { strong: 0, moderate: 0, weak: 0, unscored: 1 },
        companies: [{ value: 'Quillberry', count: 1 }],
        locations: [],
        countries: [],
        worldwide: 1,
        reachUnknown: 0,
      });
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it.each([
      ['saved', { saved_at: { not: null } }],
      ['applied', { applied_at: { not: null } }],
      ['hidden', { hidden_at: { not: null } }],
    ])('reads view %s', async (view, condition) => {
      await request(app.getHttpServer())
        .get(`${BASE}/feed/facets`)
        .query({ view })
        .set(auth)
        .expect(200);

      expect(prisma.userJobState.findMany.mock.calls[0][0].where).toEqual({
        auth0_user_id: USER,
        posting: { source: { not: 'manual' } },
        ...condition,
      });
    });

    it.each([
      ['an unknown view', { view: 'archived' }],
      ['a filter (facets ignore filters)', { remote: 'true' }],
    ])('answers 400 for %s', async (_label, query) => {
      await request(app.getHttpServer())
        .get(`${BASE}/feed/facets`)
        .query(query)
        .set(auth)
        .expect(400);
      expect(prisma.userJobState.findMany).not.toHaveBeenCalled();
    });
  });

  describe('GET salary-options', () => {
    it('defaults to the currency of the first draft Location and lists the codes only', async () => {
      const response = await request(app.getHttpServer())
        .get(`${BASE}/salary-options?period=month`)
        .set(auth)
        .expect(200);

      // ARS 1,500 per USD: USD 20,000 a year is ARS 2,500,000 a month.
      expect(response.body).toEqual({
        defaultCurrency: 'ARS',
        currencies: ['USD', 'ARS', 'BRL', 'EUR', 'KWD'],
        suggestions: [2_500_000, 4_400_000, 6_300_000, 10_000_000, 15_000_000],
      });
      expect(prisma.jobsUserSettings.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        select: { draft_locations: true },
      });
    });

    it('suggests in the requested currency, per year by default', async () => {
      const response = await request(app.getHttpServer())
        .get(`${BASE}/salary-options?currency=usd`)
        .set(auth)
        .expect(200);

      expect(response.body.suggestions).toEqual([
        20_000, 35_000, 50_000, 80_000, 120_000,
      ]);
    });

    it('answers 400 UNKNOWN_CURRENCY for a currency with no rate', async () => {
      const response = await request(app.getHttpServer())
        .get(`${BASE}/salary-options?currency=ZZZ`)
        .set(auth)
        .expect(400);

      expect(response.body.message).toMatchObject({
        code: 'UNKNOWN_CURRENCY',
        details: { currency: 'ZZZ' },
      });
    });

    it.each(['currency=AR', 'period=week'])(
      'answers 400 for the malformed %s',
      async (query) => {
        await request(app.getHttpServer())
          .get(`${BASE}/salary-options?${query}`)
          .set(auth)
          .expect(400);
      },
    );
  });

  describe('GET postings/:postingId', () => {
    it('returns the posting of the token user with the full description', async () => {
      const response = await request(app.getHttpServer())
        .get(`${BASE}/postings/${POSTING}`)
        .set(auth)
        .expect(200);

      expect(response.body.item).toMatchObject({
        postingId: POSTING,
        job: {
          description: 'Build the design system.',
          id: 'fx-01',
          locationRestrictions: [],
          timezoneRestrictions: [],
          remoteScope: 'worldwide',
          expiresAt: null,
          attribution: null,
          syndicationAllowed: true,
        },
      });
    });

    it('answers 400 for an id that is not a UUID', async () => {
      await request(app.getHttpServer())
        .get(`${BASE}/postings/fx-01`)
        .set(auth)
        .expect(400);
      expect(prisma.userJobState.findUnique).not.toHaveBeenCalled();
    });

    it('answers 404 JOB_NOT_FOUND for a posting of another user', async () => {
      const response = await request(app.getHttpServer())
        .get(`${BASE}/postings/${FOREIGN_POSTING}`)
        .set(auth)
        .expect(404);

      expect(response.body.message).toMatchObject({
        statusCode: 404,
        code: 'JOB_NOT_FOUND',
      });
    });
  });

  describe('state mutations', () => {
    const SET_ONCE = [
      ['seen', 'seenAt'],
      ['save', 'savedAt'],
      ['hide', 'hiddenAt'],
      ['applied', 'appliedAt'],
    ] as const;

    it.each(SET_ONCE)(
      'POST %s answers 200 with the state and keeps the first time',
      async (action, field) => {
        const first = await request(app.getHttpServer())
          .post(`${BASE}/postings/${POSTING}/${action}`)
          .set(auth)
          .expect(200);
        await new Promise((resolve) => setTimeout(resolve, 5));
        const second = await request(app.getHttpServer())
          .post(`${BASE}/postings/${POSTING}/${action}`)
          .set(auth)
          .expect(200);

        expect(first.body.postingId).toBe(POSTING);
        expect(first.body.state[field]).toEqual(expect.any(String));
        expect(second.body.state[field]).toBe(first.body.state[field]);
      },
    );

    it.each([
      ['save', 'savedAt'],
      ['hide', 'hiddenAt'],
      ['applied', 'appliedAt'],
    ] as const)(
      'DELETE %s clears the mark, twice in a row',
      async (action, field) => {
        await request(app.getHttpServer())
          .post(`${BASE}/postings/${POSTING}/${action}`)
          .set(auth)
          .expect(200);

        for (let i = 0; i < 2; i++) {
          const response = await request(app.getHttpServer())
            .delete(`${BASE}/postings/${POSTING}/${action}`)
            .set(auth)
            .expect(200);
          expect(response.body.state[field]).toBeNull();
        }
      },
    );

    const FOREIGN_STATE_ROUTES = ROUTES.filter(([, path]) =>
      /seen|save|hide|applied/.test(path),
    ).map(([method, path]): [typeof method, string] => [
      method,
      path.replace(POSTING, FOREIGN_POSTING),
    ]);

    it.each(FOREIGN_STATE_ROUTES)(
      '%s %s (a posting of another user) answers 404 JOB_NOT_FOUND',
      async (method, path) => {
        const before = { ...findRow(OTHER_USER, FOREIGN_POSTING) };

        const response = await request(app.getHttpServer())
          [method](path)
          .set(auth)
          .expect(404);

        expect(response.body.message).toMatchObject({ code: 'JOB_NOT_FOUND' });
        expect(findRow(OTHER_USER, FOREIGN_POSTING)).toEqual(before);
      },
    );

    it('answers 400 for an id that is not a UUID', async () => {
      await request(app.getHttpServer())
        .post(`${BASE}/postings/not-a-uuid/save`)
        .set(auth)
        .expect(400);
      expect(prisma.userJobState.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('pasted description', () => {
    const PASTED = 'Responsibilities: build the design system. '.repeat(6);
    const put = (postingId: string, body: unknown) =>
      request(app.getHttpServer())
        .put(`${BASE}/postings/${postingId}/description`)
        .set(auth)
        .send(body as object);
    const remove = (postingId: string) =>
      request(app.getHttpServer())
        .delete(`${BASE}/postings/${postingId}/description`)
        .set(auth);

    it('PUT stores the cleaned text and answers the state; the detail and the feed show it', async () => {
      const response = await put(POSTING, {
        text: `  \u0000${PASTED}\u0007\r\n\r\n\r\n\r\nMore.  `,
      }).expect(200);

      expect(response.body).toMatchObject({
        postingId: POSTING,
        state: { hasCustomDescription: true },
      });
      const stored = findRow(USER, POSTING);
      expect(stored?.custom_description).toBe(`${PASTED}\n\nMore.`);
      expect(stored?.custom_description_updated_at).toEqual(expect.any(Date));

      const detail = await request(app.getHttpServer())
        .get(`${BASE}/postings/${POSTING}`)
        .set(auth)
        .expect(200);
      expect(detail.body.customDescription).toBe(`${PASTED}\n\nMore.`);
      expect(detail.body.item.state.hasCustomDescription).toBe(true);
      // The posting's own description is unchanged.
      expect(detail.body.item.job.description).toBe('Build the design system.');

      const feed = await request(app.getHttpServer())
        .get(`${BASE}/feed`)
        .set(auth)
        .expect(200);
      expect(feed.body.items[0].state.hasCustomDescription).toBe(true);
      expect(feed.body.items[0]).not.toHaveProperty('customDescription');
    });

    it.each([
      ['too short after trimming', { text: `   ${'x'.repeat(199)}   ` }],
      ['too long', { text: 'x'.repeat(12_001) }],
      ['not a string', { text: 12345 }],
      ['missing', {}],
      ['with an unknown field', { text: PASTED, extra: true }],
    ])('PUT answers 400 for a text %s', async (_label, body) => {
      await put(POSTING, body).expect(400);
      expect(prisma.userJobState.updateMany).not.toHaveBeenCalled();
    });

    it('accepts exactly 200 and 12000 characters', async () => {
      await put(POSTING, { text: 'x'.repeat(200) }).expect(200);
      await put(POSTING, { text: 'x'.repeat(12_000) }).expect(200);
    });

    it('DELETE clears it, twice in a row', async () => {
      await put(POSTING, { text: PASTED }).expect(200);

      for (let i = 0; i < 2; i++) {
        const response = await remove(POSTING).expect(200);
        expect(response.body.state.hasCustomDescription).toBe(false);
      }
      expect(findRow(USER, POSTING)).toMatchObject({
        custom_description: null,
        custom_description_updated_at: null,
      });
      const detail = await request(app.getHttpServer())
        .get(`${BASE}/postings/${POSTING}`)
        .set(auth)
        .expect(200);
      expect(detail.body.customDescription).toBeNull();
    });

    it('answers 404 JOB_NOT_FOUND for a posting of another user', async () => {
      const before = { ...findRow(OTHER_USER, FOREIGN_POSTING) };

      for (const response of [
        await put(FOREIGN_POSTING, { text: PASTED }).expect(404),
        await remove(FOREIGN_POSTING).expect(404),
      ]) {
        expect(response.body.message).toMatchObject({ code: 'JOB_NOT_FOUND' });
      }
      expect(findRow(OTHER_USER, FOREIGN_POSTING)).toEqual(before);
    });
  });

  describe('POST tailor', () => {
    it('creates a CV from a template and answers 200', async () => {
      const response = await request(app.getHttpServer())
        .post(`${BASE}/postings/${POSTING}/tailor`)
        .set(auth)
        .send({ templateId: TEMPLATE })
        .expect(200);

      expect(response.body).toMatchObject({
        cvId: 'cv-new',
        created: true,
        reused: false,
      });
      expect(findRow(USER, POSTING)?.tailored_cv_id).toBe('cv-new');
      expect(findRow(USER, POSTING)?.tailor_started_at).toBeNull();
    });

    it('reuses the tailored CV, and forceNew creates another', async () => {
      const row = findRow(USER, POSTING) as Row;
      row.tailored_cv_id = TAILORED_CV;

      const reused = await request(app.getHttpServer())
        .post(`${BASE}/postings/${POSTING}/tailor`)
        .set(auth)
        .send({ templateId: TEMPLATE })
        .expect(200);
      expect(reused.body).toMatchObject({
        cvId: TAILORED_CV,
        created: false,
        reused: true,
      });
      expect(cv.createCvDraft).not.toHaveBeenCalled();

      const forced = await request(app.getHttpServer())
        .post(`${BASE}/postings/${POSTING}/tailor`)
        .set(auth)
        .send({ templateId: TEMPLATE, forceNew: true })
        .expect(200);
      expect(forced.body).toMatchObject({ cvId: 'cv-new', reused: false });
      expect(row.tailored_cv_id).toBe('cv-new');
    });

    it('answers 409 TAILOR_IN_PROGRESS while another tailor holds the claim', async () => {
      (findRow(USER, POSTING) as Row).tailor_started_at = new Date();

      const response = await request(app.getHttpServer())
        .post(`${BASE}/postings/${POSTING}/tailor`)
        .set(auth)
        .send({ templateId: TEMPLATE })
        .expect(409);

      expect(response.body.message).toMatchObject({
        code: 'TAILOR_IN_PROGRESS',
      });
      expect(cv.createCvDraft).not.toHaveBeenCalled();
    });

    it('answers 404 TEMPLATE_NOT_FOUND for a template the user cannot use', async () => {
      const response = await request(app.getHttpServer())
        .post(`${BASE}/postings/${POSTING}/tailor`)
        .set(auth)
        .send({ templateId: '9c4f5061-7d8e-4f90-a012-c3d4e5f6a7b8' })
        .expect(404);

      expect(response.body.message).toMatchObject({
        code: 'TEMPLATE_NOT_FOUND',
      });
    });

    it('answers 400 TAILOR_TARGET_INVALID with neither target', async () => {
      const response = await request(app.getHttpServer())
        .post(`${BASE}/postings/${POSTING}/tailor`)
        .set(auth)
        .send({})
        .expect(400);

      expect(response.body.message).toMatchObject({
        code: 'TAILOR_TARGET_INVALID',
      });
    });

    it('answers 404 JOB_NOT_FOUND for a posting of another user', async () => {
      const response = await request(app.getHttpServer())
        .post(`${BASE}/postings/${FOREIGN_POSTING}/tailor`)
        .set(auth)
        .send({ templateId: TEMPLATE })
        .expect(404);

      expect(response.body.message).toMatchObject({ code: 'JOB_NOT_FOUND' });
    });

    it.each([
      ['a templateId that is not a UUID', { templateId: 'basic' }],
      ['an unknown key', { templateId: TEMPLATE, userId: OTHER_USER }],
      ['an empty cvName', { templateId: TEMPLATE, cvName: '   ' }],
      [
        'a cvName over 120 chars',
        { templateId: TEMPLATE, cvName: 'x'.repeat(121) },
      ],
      [
        'a forceNew that is not a boolean',
        { templateId: TEMPLATE, forceNew: 'yes' },
      ],
    ])('answers 400 for %s', async (_label, body) => {
      await request(app.getHttpServer())
        .post(`${BASE}/postings/${POSTING}/tailor`)
        .set(auth)
        .send(body)
        .expect(400);
      expect(prisma.userJobState.findUnique).not.toHaveBeenCalled();
    });
  });
});
