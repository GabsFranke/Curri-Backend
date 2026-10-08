import {
  Controller,
  Delete,
  DynamicModule,
  HttpCode,
  INestApplication,
  Injectable,
  Module,
  Param,
  Post,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AuthGuard, PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { SavedJob, SavedJobSearch } from '@prisma/client';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { PrismaService } from '../../../database/prisma.service';
import { JobRefDto } from '../../dto/job-ref.dto';
import { JobsModule } from '../../jobs.module';
import { JobSearchService } from '../../shared/services/job-search.service';
import type { JobListing } from '../../types/job.types';
import { DashboardJobsModule } from '../dashboard-jobs.module';
import { SavedJobsController } from './saved-jobs.controller';
import { SavedJobsModule } from './saved-jobs.module';
import { MAX_SAVED_JOBS, SavedJobsService } from './saved-jobs.service';
import {
  MAX_SAVED_SEARCHES,
  SavedSearchesService,
} from './saved-searches.service';

const TEST_JWT_SECRET = 'saved-jobs-controller-spec-secret';
const USER = 'auth0|user-a';
const BASE = '/api/v1/dashboard/jobs';
const SEARCH_ID = '7f1c2a9e-0000-4000-8000-000000000001';

/** Real `passport-jwt` verification with a test secret, registered as 'jwt'. */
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

/** Calls received by the stand-in for `DashboardJobsController`'s hide routes. */
const hideCalls: Array<{ method: string; source: string; jobId: string }> = [];

/**
 * Stand-in for the hide and unhide routes `DashboardJobsController` declares
 * on the same prefix (contract 3.4), so route precedence (risk R17) can be
 * checked without the dashboard core's dependencies.
 */
@Controller('dashboard/jobs')
@UseGuards(AuthGuard('jwt'))
class HideRoutesStubController {
  @Post(':source/:jobId/hide')
  @HttpCode(204)
  hide(@Param() params: JobRefDto): void {
    hideCalls.push({ method: 'POST', ...params });
  }

  @Delete(':source/:jobId/hide')
  @HttpCode(204)
  unhide(@Param() params: JobRefDto): void {
    hideCalls.push({ method: 'DELETE', ...params });
  }
}

@Module({})
class SavedRoutesTestModule {}

@Module({})
class DashboardRoutesTestModule {}

function listing(overrides: Partial<JobListing> = {}): JobListing {
  return {
    id: 'fx-01',
    source: 'fixture',
    title: 'Senior React Engineer',
    company: 'Quillberry Health',
    description: 'Build accessible React interfaces. '.repeat(40),
    url: 'https://jobs.example.com/fx-01',
    location: 'Remote (US)',
    postedDate: new Date('2026-10-01T12:00:00.000Z'),
    sourceIds: { fixture: 'fx-01' },
    ...overrides,
  };
}

function searchRow(overrides: Partial<SavedJobSearch> = {}): SavedJobSearch {
  return {
    id: SEARCH_ID,
    auth0_user_id: USER,
    name: 'Remote React',
    queries: ['react developer remote'],
    filters: null,
    sort: null,
    ai_query_keys: [],
    created_at: new Date('2026-10-01T10:00:00.000Z'),
    updated_at: new Date('2026-10-02T10:00:00.000Z'),
    ...overrides,
  };
}

function createPrisma() {
  return {
    savedJobSearch: {
      findMany: jest.fn().mockResolvedValue([searchRow()]),
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      upsert: jest
        .fn()
        .mockImplementation(({ create }: { create: Record<string, unknown> }) =>
          Promise.resolve(
            searchRow({
              name: create.name as string,
              queries: create.queries as string[],
            }),
          ),
        ),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    savedJob: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      upsert: jest
        .fn()
        .mockImplementation(({ create }: { create: Record<string, unknown> }) =>
          Promise.resolve({
            id: 'saved-1',
            auth0_user_id: USER,
            source: create.source,
            external_job_id: create.external_job_id,
            job_snapshot: create.job_snapshot,
            saved_at: new Date('2026-10-03T09:00:00.000Z'),
          } as SavedJob),
        ),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    jobMatchResult: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  };
}

type PrismaMock = ReturnType<typeof createPrisma>;

/**
 * Builds the app with the real controller and services (Prisma and job
 * search mocked), the same pipe, filter and prefix as `main.ts`, and the two
 * route modules registered in the order `JobsModule` imports their real
 * counterparts.
 */
async function createApp(
  prisma: PrismaMock,
  jobSearch: { resolveJobs: jest.Mock },
): Promise<INestApplication> {
  const savedRoutes: DynamicModule = {
    module: SavedRoutesTestModule,
    controllers: [SavedJobsController],
    providers: [
      SavedSearchesService,
      SavedJobsService,
      { provide: PrismaService, useValue: prisma },
      { provide: JobSearchService, useValue: jobSearch },
    ],
  };
  const dashboardRoutes: DynamicModule = {
    module: DashboardRoutesTestModule,
    controllers: [HideRoutesStubController],
  };

  const order = Reflect.getMetadata('imports', JobsModule) as unknown[];
  const routeModules = [
    { real: SavedJobsModule, test: savedRoutes },
    { real: DashboardJobsModule, test: dashboardRoutes },
  ]
    .sort((a, b) => order.indexOf(a.real) - order.indexOf(b.real))
    .map(({ test }) => test);

  const moduleRef = await Test.createTestingModule({
    imports: routeModules,
    providers: [TestJwtStrategy],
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

describe('SavedJobsController (HTTP)', () => {
  const token = new JwtService({ secret: TEST_JWT_SECRET }).sign({
    sub: USER,
  });
  const auth = { Authorization: `Bearer ${token}` };

  let app: INestApplication;
  let prisma: PrismaMock;
  let jobSearch: { resolveJobs: jest.Mock };

  beforeEach(async () => {
    hideCalls.length = 0;
    prisma = createPrisma();
    jobSearch = {
      resolveJobs: jest
        .fn()
        .mockResolvedValue({ found: [listing()], missing: [] }),
    };
    app = await createApp(prisma, jobSearch);
  });

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  describe('authentication', () => {
    it.each([
      ['GET', '/saved-searches'],
      ['POST', '/saved-searches'],
      ['DELETE', `/saved-searches/${SEARCH_ID}`],
      ['GET', '/saved-jobs'],
      ['POST', '/saved-jobs'],
      ['DELETE', '/saved-jobs/fixture/fx-01'],
    ])('%s %s returns 401 without a JWT', async (method, path) => {
      const url = `${BASE}${path}`;
      const req =
        method === 'GET'
          ? http().get(url)
          : method === 'POST'
            ? http().post(url).send({})
            : http().delete(url);

      const res = await req.expect(401);

      expect(res.body.message).toEqual(
        expect.objectContaining({ statusCode: 401 }),
      );
      expect(prisma.savedJobSearch.findMany).not.toHaveBeenCalled();
      expect(prisma.savedJob.deleteMany).not.toHaveBeenCalled();
    });

    it('returns 401 for a token signed with another secret', async () => {
      const forged = new JwtService({ secret: 'wrong' }).sign({ sub: USER });

      await http()
        .get(`${BASE}/saved-jobs`)
        .set('Authorization', `Bearer ${forged}`)
        .expect(401);
    });
  });

  describe('saved searches', () => {
    it("GET lists the caller's searches", async () => {
      const res = await http()
        .get(`${BASE}/saved-searches`)
        .set(auth)
        .expect(200);

      expect(prisma.savedJobSearch.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { auth0_user_id: USER } }),
      );
      expect(res.body).toEqual([
        {
          id: SEARCH_ID,
          name: 'Remote React',
          queries: ['react developer remote'],
          filters: null,
          createdAt: '2026-10-01T10:00:00.000Z',
          updatedAt: '2026-10-02T10:00:00.000Z',
        },
      ]);
    });

    it('POST creates with 201 and trims the name and queries', async () => {
      const res = await http()
        .post(`${BASE}/saved-searches`)
        .set(auth)
        .send({
          name: '  Remote React  ',
          queries: [' react developer ', 'frontend engineer'],
          filters: { remote: false, matchTier: 'strong' },
        })
        .expect(201);

      expect(prisma.savedJobSearch.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id_name: { auth0_user_id: USER, name: 'Remote React' },
          },
          create: expect.objectContaining({
            name: 'Remote React',
            queries: ['react developer', 'frontend engineer'],
            filters: { remote: false, matchTier: 'strong' },
          }),
        }),
      );
      expect(res.body).toEqual(
        expect.objectContaining({ id: SEARCH_ID, name: 'Remote React' }),
      );
    });

    it('POST with an existing name overwrites it (upsert by name) with 201', async () => {
      prisma.savedJobSearch.findUnique.mockResolvedValue({ id: SEARCH_ID });
      prisma.savedJobSearch.count.mockResolvedValue(MAX_SAVED_SEARCHES);

      await http()
        .post(`${BASE}/saved-searches`)
        .set(auth)
        .send({ name: 'Remote React', queries: ['vue developer'] })
        .expect(201);

      expect(prisma.savedJobSearch.count).not.toHaveBeenCalled();
      expect(prisma.savedJobSearch.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: expect.objectContaining({ queries: ['vue developer'] }),
        }),
      );
    });

    it('POST of a 21st search returns 409 SAVED_SEARCHES_LIMIT', async () => {
      prisma.savedJobSearch.count.mockResolvedValue(MAX_SAVED_SEARCHES);

      const res = await http()
        .post(`${BASE}/saved-searches`)
        .set(auth)
        .send({ name: 'One too many', queries: ['react developer'] })
        .expect(409);

      expect(res.body.message).toEqual(
        expect.objectContaining({
          statusCode: 409,
          code: 'SAVED_SEARCHES_LIMIT',
        }),
      );
      expect(prisma.savedJobSearch.upsert).not.toHaveBeenCalled();
    });

    it.each([
      ['no queries', { name: 'x', queries: [] }],
      ['a blank name', { name: '   ', queries: ['react'] }],
      ['a name over 80 chars', { name: 'n'.repeat(81), queries: ['react'] }],
      ['an 11th query', { name: 'x', queries: Array(11).fill('react') }],
      ['a 1-char query', { name: 'x', queries: [' r '] }],
      ['an unknown key', { name: 'x', queries: ['react'], extra: 1 }],
      [
        'an invalid matchTier',
        { name: 'x', queries: ['react'], filters: { matchTier: 'top' } },
      ],
    ])('POST with %s returns 400', async (_label, body) => {
      await http()
        .post(`${BASE}/saved-searches`)
        .set(auth)
        .send(body)
        .expect(400);

      expect(prisma.savedJobSearch.upsert).not.toHaveBeenCalled();
    });

    it("DELETE returns 204 and is scoped to the caller's rows", async () => {
      await http()
        .delete(`${BASE}/saved-searches/${SEARCH_ID}`)
        .set(auth)
        .expect(204);

      expect(prisma.savedJobSearch.deleteMany).toHaveBeenCalledWith({
        where: { id: SEARCH_ID, auth0_user_id: USER },
      });
    });

    it("DELETE of a missing or another user's search returns 404 SAVED_SEARCH_NOT_FOUND", async () => {
      prisma.savedJobSearch.deleteMany.mockResolvedValue({ count: 0 });

      const res = await http()
        .delete(`${BASE}/saved-searches/${SEARCH_ID}`)
        .set(auth)
        .expect(404);

      expect(res.body.message).toEqual(
        expect.objectContaining({ code: 'SAVED_SEARCH_NOT_FOUND' }),
      );
    });
  });

  describe('saved jobs', () => {
    it('POST saves a snapshot and returns 201 SavedJob', async () => {
      const res = await http()
        .post(`${BASE}/saved-jobs`)
        .set(auth)
        .send({ source: 'fixture', jobId: 'fx-01' })
        .expect(201);

      expect(res.body).toEqual({
        id: 'saved-1',
        source: 'fixture',
        jobId: 'fx-01',
        job: expect.objectContaining({
          id: 'fx-01',
          description: 'Build accessible React interfaces. '.repeat(40),
          postedDate: '2026-10-01T12:00:00.000Z',
        }),
        savedAt: '2026-10-03T09:00:00.000Z',
        match: null,
      });
    });

    it('POST is idempotent: saving again returns 201 without a limit check', async () => {
      prisma.savedJob.findUnique.mockResolvedValue({ id: 'saved-1' });
      prisma.savedJob.count.mockResolvedValue(MAX_SAVED_JOBS);

      await http()
        .post(`${BASE}/saved-jobs`)
        .set(auth)
        .send({ source: 'fixture', jobId: 'fx-01' })
        .expect(201);

      expect(prisma.savedJob.count).not.toHaveBeenCalled();
      expect(prisma.savedJob.upsert).toHaveBeenCalledTimes(1);
    });

    it('POST of a 201st job returns 409 SAVED_JOBS_LIMIT', async () => {
      prisma.savedJob.count.mockResolvedValue(MAX_SAVED_JOBS);

      const res = await http()
        .post(`${BASE}/saved-jobs`)
        .set(auth)
        .send({ source: 'fixture', jobId: 'fx-01' })
        .expect(409);

      expect(res.body.message).toEqual(
        expect.objectContaining({ code: 'SAVED_JOBS_LIMIT' }),
      );
    });

    it('POST of an unresolvable job returns 404 JOB_NOT_FOUND', async () => {
      jobSearch.resolveJobs.mockResolvedValue({
        found: [],
        missing: [{ source: 'fixture', jobId: 'gone' }],
      });

      const res = await http()
        .post(`${BASE}/saved-jobs`)
        .set(auth)
        .send({ source: 'fixture', jobId: 'gone' })
        .expect(404);

      expect(res.body.message).toEqual(
        expect.objectContaining({ code: 'JOB_NOT_FOUND' }),
      );
      expect(prisma.savedJob.upsert).not.toHaveBeenCalled();
    });

    it.each([
      ['an uppercase source', { source: 'Fixture', jobId: 'fx-01' }],
      ['an empty jobId', { source: 'fixture', jobId: '' }],
      ['a missing jobId', { source: 'fixture' }],
    ])('POST with %s returns 400', async (_label, body) => {
      await http().post(`${BASE}/saved-jobs`).set(auth).send(body).expect(400);

      expect(jobSearch.resolveJobs).not.toHaveBeenCalled();
    });

    it("GET lists the caller's saved jobs", async () => {
      await http().get(`${BASE}/saved-jobs`).set(auth).expect(200, []);

      expect(prisma.savedJob.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { auth0_user_id: USER } }),
      );
    });

    it('DELETE returns 204, also when nothing was saved', async () => {
      await http()
        .delete(`${BASE}/saved-jobs/fixture/fx-01`)
        .set(auth)
        .expect(204);
      prisma.savedJob.deleteMany.mockResolvedValue({ count: 0 });
      await http()
        .delete(`${BASE}/saved-jobs/fixture/fx-01`)
        .set(auth)
        .expect(204);

      expect(prisma.savedJob.deleteMany).toHaveBeenCalledTimes(2);
      expect(prisma.savedJob.deleteMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          OR: [{ source: 'fixture', external_job_id: 'fx-01' }],
        },
      });
    });

    it('DELETE URL-decodes a jobId with reserved characters', async () => {
      await http()
        .delete(`${BASE}/saved-jobs/fixture/${encodeURIComponent('a/b=')}`)
        .set(auth)
        .expect(204);

      expect(jobSearch.resolveJobs).toHaveBeenCalledWith(
        [{ source: 'fixture', jobId: 'a/b=' }],
        { allowProviderFetch: false },
      );
    });

    it('DELETE with an invalid source returns 400', async () => {
      await http()
        .delete(`${BASE}/saved-jobs/Not_A_Source/fx-01`)
        .set(auth)
        .expect(400);

      expect(prisma.savedJob.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('route precedence with the hide routes (R17)', () => {
    it('JobsModule imports SavedJobsModule before DashboardJobsModule', () => {
      const order = Reflect.getMetadata('imports', JobsModule) as unknown[];

      expect(order.indexOf(SavedJobsModule)).toBeGreaterThanOrEqual(0);
      expect(order.indexOf(SavedJobsModule)).toBeLessThan(
        order.indexOf(DashboardJobsModule),
      );
    });

    it('DELETE saved-jobs/fixture/hide reaches the saved-jobs handler, not unhide', async () => {
      jobSearch.resolveJobs.mockResolvedValue({
        found: [],
        missing: [{ source: 'fixture', jobId: 'hide' }],
      });

      await http()
        .delete(`${BASE}/saved-jobs/fixture/hide`)
        .set(auth)
        .expect(204);

      expect(prisma.savedJob.deleteMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          OR: [{ source: 'fixture', external_job_id: 'hide' }],
        },
      });
      expect(hideCalls).toEqual([]);
    });

    it('DELETE fixture/fx-01/hide reaches unhide, not the saved-jobs handler', async () => {
      await http().delete(`${BASE}/fixture/fx-01/hide`).set(auth).expect(204);

      expect(hideCalls).toEqual([
        { method: 'DELETE', source: 'fixture', jobId: 'fx-01' },
      ]);
      expect(prisma.savedJob.deleteMany).not.toHaveBeenCalled();
    });

    it('POST fixture/fx-01/hide reaches hide, not the saved-jobs handler', async () => {
      await http().post(`${BASE}/fixture/fx-01/hide`).set(auth).expect(204);

      expect(hideCalls).toEqual([
        { method: 'POST', source: 'fixture', jobId: 'fx-01' },
      ]);
      expect(jobSearch.resolveJobs).not.toHaveBeenCalled();
    });
  });
});
