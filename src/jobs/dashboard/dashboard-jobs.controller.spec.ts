import { INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { PassportModule, PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { sign } from 'jsonwebtoken';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { DashboardJobsController } from './dashboard-jobs.controller';
import { DashboardJobsService } from './dashboard-jobs.service';

const TEST_JWT_SECRET = 'dashboard-jobs-controller-spec';
const USER = 'auth0|user-1';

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

const ROUTES: Array<[method: 'get' | 'post' | 'delete', path: string]> = [
  ['get', '/api/v1/dashboard/jobs/search-status'],
  ['post', '/api/v1/dashboard/jobs/queries/build'],
  ['post', '/api/v1/dashboard/jobs/queries/suggest'],
  ['post', '/api/v1/dashboard/jobs/search'],
  ['post', '/api/v1/dashboard/jobs/match/estimate'],
  ['post', '/api/v1/dashboard/jobs/match'],
  ['post', '/api/v1/dashboard/jobs/fixture/fx-01/hide'],
  ['delete', '/api/v1/dashboard/jobs/fixture/fx-01/hide'],
  ['post', '/api/v1/dashboard/jobs/fixture/fx-01/tailor'],
];

describe('DashboardJobsController (HTTP)', () => {
  let app: INestApplication;
  let service: Record<string, jest.Mock>;
  const token = sign({ sub: USER }, TEST_JWT_SECRET);
  const auth = { Authorization: `Bearer ${token}` };

  beforeAll(async () => {
    service = {
      getStatus: jest.fn().mockResolvedValue({ providers: ['fixture'] }),
      buildQueries: jest.fn().mockResolvedValue({
        queries: ['react developer'],
        profileQueries: ['react developer'],
        aiQueries: [],
      }),
      suggestQueries: jest.fn().mockResolvedValue({
        suggestions: [],
        charge: {
          free: false,
          costCents: 0,
          promptTokens: 0,
          completionTokens: 0,
        },
      }),
      search: jest.fn().mockResolvedValue({ jobs: [], total: 0 }),
      estimate: jest.fn().mockResolvedValue({ totalJobs: 1 }),
      match: jest.fn().mockResolvedValue({ matches: [], skipped: [] }),
      hide: jest.fn().mockResolvedValue(undefined),
      unhide: jest.fn().mockResolvedValue(undefined),
      tailor: jest.fn().mockResolvedValue({ cvId: 'cv-1', created: true }),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule],
      controllers: [DashboardJobsController],
      providers: [
        TestJwtStrategy,
        { provide: DashboardJobsService, useValue: service },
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

  afterAll(async () => {
    await app.close();
  });

  describe('without a valid JWT', () => {
    const expectServiceUntouched = (): void => {
      for (const handler of Object.values(service)) {
        expect(handler).not.toHaveBeenCalled();
      }
    };

    it.each(ROUTES)('%s %s returns 401', async (method, path) => {
      await request(app.getHttpServer())[method](path).send({}).expect(401);
      expectServiceUntouched();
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
        expectServiceUntouched();
      },
    );
  });

  describe('with a valid JWT', () => {
    it('GET search-status passes the user id', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/dashboard/jobs/search-status')
        .set(auth)
        .expect(200, { providers: ['fixture'] });
      expect(service.getStatus).toHaveBeenCalledWith(USER);
    });

    it('POST queries/build answers 200, not 201', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/dashboard/jobs/queries/build')
        .set(auth)
        .expect(200);
      expect(service.buildQueries).toHaveBeenCalledWith(USER);
    });

    it('POST queries/suggest trims existing queries', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/dashboard/jobs/queries/suggest')
        .set(auth)
        .send({ existingQueries: ['  react developer '] })
        .expect(200);
      expect(service.suggestQueries).toHaveBeenCalledWith(USER, [
        'react developer',
      ]);
    });

    it('POST search validates the body', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/dashboard/jobs/search')
        .set(auth)
        .send({ queries: [], unexpected: true })
        .expect(400);
      expect(JSON.stringify(response.body.message)).toContain('queries');
      expect(service.search).not.toHaveBeenCalled();
    });

    it('POST search passes a validated request', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/dashboard/jobs/search')
        .set(auth)
        .send({
          queries: [' react developer '],
          filters: { remote: false, matchTier: 'strong' },
          sort: 'match',
          page: 2,
          limit: 10,
          refresh: true,
        })
        .expect(200);
      expect(service.search).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({
          queries: ['react developer'],
          filters: expect.objectContaining({
            remote: false,
            matchTier: 'strong',
          }),
          sort: 'match',
          page: 2,
          limit: 10,
          refresh: true,
        }),
      );
    });

    it('POST match/estimate answers 200', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/dashboard/jobs/match/estimate')
        .set(auth)
        .send({ jobs: [{ source: 'fixture', jobId: 'fx-01' }] })
        .expect(200, { totalJobs: 1 });
    });

    it('POST match passes the refs and expectFree', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/dashboard/jobs/match')
        .set(auth)
        .send({
          jobs: [{ source: 'fixture', jobId: 'fx-01' }],
          expectFree: true,
        })
        .expect(200);
      expect(service.match).toHaveBeenCalledWith(
        USER,
        [expect.objectContaining({ source: 'fixture', jobId: 'fx-01' })],
        true,
      );
    });

    it('POST match rejects more than 50 refs', async () => {
      const jobs = Array.from({ length: 51 }, (_, i) => ({
        source: 'fixture',
        jobId: `fx-${i}`,
      }));
      await request(app.getHttpServer())
        .post('/api/v1/dashboard/jobs/match')
        .set(auth)
        .send({ jobs })
        .expect(400);
      expect(service.match).not.toHaveBeenCalled();
    });

    it('POST hide answers 204 with the decoded job id', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/dashboard/jobs/jsearch/abc%2Fdef%3D%3D/hide')
        .set(auth)
        .expect(204);
      expect(service.hide).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({ source: 'jsearch', jobId: 'abc/def==' }),
      );
    });

    it('DELETE hide answers 204', async () => {
      await request(app.getHttpServer())
        .delete('/api/v1/dashboard/jobs/fixture/fx-01/hide')
        .set(auth)
        .expect(204);
      expect(service.unhide).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({ source: 'fixture', jobId: 'fx-01' }),
      );
    });

    it('rejects an invalid source param with 400', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/dashboard/jobs/Bad_Source/fx-01/hide')
        .set(auth)
        .expect(400);
      expect(service.hide).not.toHaveBeenCalled();
    });

    it('POST tailor answers 201', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/dashboard/jobs/fixture/fx-01/tailor')
        .set(auth)
        .send({ templateId: '6f1c2f4e-8d2b-4c55-9a51-1d3c5b7e9f01' })
        .expect(201, { cvId: 'cv-1', created: true });
      expect(service.tailor).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({ source: 'fixture', jobId: 'fx-01' }),
        expect.objectContaining({
          templateId: '6f1c2f4e-8d2b-4c55-9a51-1d3c5b7e9f01',
        }),
      );
    });

    it('POST tailor rejects a non-uuid cvId', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/dashboard/jobs/fixture/fx-01/tailor')
        .set(auth)
        .send({ cvId: 'not-a-uuid' })
        .expect(400);
      expect(service.tailor).not.toHaveBeenCalled();
    });
  });
});
