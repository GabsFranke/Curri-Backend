import { INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { SearchDraftController } from './search-draft.controller';
import { SearchDraftService } from './search-draft.service';

const TEST_JWT_SECRET = 'search-draft-controller-spec-secret';
const USER = 'auth0|user-a';
const BASE = '/api/v1/dashboard/jobs';

const DRAFT = {
  queries: ['react developer'],
  filters: {},
  sort: 'found',
  aiQueryKeys: [],
  aiQueryReasons: {},
  updatedAt: null,
  providerRequests: 1,
};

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

function createService() {
  return {
    get: jest.fn().mockResolvedValue(DRAFT),
    put: jest.fn().mockResolvedValue(DRAFT),
    suggest: jest.fn().mockResolvedValue({
      suggestions: [],
      charge: {
        free: false,
        costCents: 0,
        promptTokens: 0,
        completionTokens: 0,
      },
      draft: DRAFT,
    }),
    build: jest.fn().mockResolvedValue({
      built: { queries: [], aiQueries: [] },
      charge: null,
      draft: DRAFT,
    }),
  };
}

/** The real controller with the same pipe, filter and prefix as `main.ts`. */
async function createApp(
  service: ReturnType<typeof createService>,
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    controllers: [SearchDraftController],
    providers: [
      TestJwtStrategy,
      { provide: SearchDraftService, useValue: service },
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

describe('SearchDraftController (HTTP)', () => {
  const token = new JwtService({ secret: TEST_JWT_SECRET }).sign({ sub: USER });
  const auth = { Authorization: `Bearer ${token}` };

  let app: INestApplication;
  let service: ReturnType<typeof createService>;

  beforeEach(async () => {
    service = createService();
    app = await createApp(service);
  });

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  describe('authentication', () => {
    it.each([
      ['GET', '/search-draft'],
      ['PUT', '/search-draft'],
      ['POST', '/search-draft/suggest'],
      ['POST', '/queries/build'],
    ])('%s %s returns 401 without a JWT', async (method, path) => {
      const url = `${BASE}${path}`;
      const req =
        method === 'GET'
          ? http().get(url)
          : method === 'PUT'
            ? http().put(url).send({ queries: [] })
            : http().post(url).send({});

      await req.expect(401);

      expect(service.get).not.toHaveBeenCalled();
      expect(service.put).not.toHaveBeenCalled();
      expect(service.suggest).not.toHaveBeenCalled();
      expect(service.build).not.toHaveBeenCalled();
    });

    it('returns 401 for a token signed with another secret', async () => {
      const forged = new JwtService({ secret: 'wrong' }).sign({ sub: USER });

      await http()
        .get(`${BASE}/search-draft`)
        .set('Authorization', `Bearer ${forged}`)
        .expect(401);
    });
  });

  it("GET search-draft returns the caller's draft", async () => {
    const res = await http().get(`${BASE}/search-draft`).set(auth).expect(200);

    expect(service.get).toHaveBeenCalledWith(USER);
    expect(res.body).toEqual(DRAFT);
  });

  describe('PUT search-draft', () => {
    it('passes the trimmed body and returns 200', async () => {
      await http()
        .put(`${BASE}/search-draft`)
        .set(auth)
        .send({
          queries: ['  react developer ', 'go developer'],
          filters: { remote: true },
          sort: 'posted',
        })
        .expect(200);

      expect(service.put).toHaveBeenCalledWith(USER, {
        queries: ['react developer', 'go developer'],
        filters: { remote: true },
        sort: 'posted',
      });
    });

    it('cleans control characters out of filter terms (never a 500 from Postgres)', async () => {
      await http()
        .put(`${BASE}/search-draft`)
        .set(auth)
        .send({
          queries: ['react developer'],
          filters: { titleExcludes: ['Senior\u0000Lead', 'Staff\u0007'] },
        })
        .expect(200);

      expect(service.put).toHaveBeenCalledWith(USER, {
        queries: ['react developer'],
        filters: { titleExcludes: ['Senior Lead', 'Staff'] },
      });
    });

    it('accepts an empty query list', async () => {
      await http()
        .put(`${BASE}/search-draft`)
        .set(auth)
        .send({ queries: [] })
        .expect(200);
    });

    it.each([
      [
        'client-sent aiQueryKeys',
        { queries: ['react'], aiQueryKeys: ['react'] },
      ],
      [
        '11 queries',
        { queries: Array.from({ length: 11 }, (_, i) => `query ${i}`) },
      ],
      ['a 1-char query', { queries: ['a'] }],
      ['a 201-char query', { queries: ['x'.repeat(201)] }],
      ['missing queries', {}],
      ['an unknown sort', { queries: ['react'], sort: 'newest' }],
      [
        'an unknown filter',
        { queries: ['react'], filters: { city: 'Lisbon' } },
      ],
      [
        'a filter term of control characters only',
        { queries: ['react'], filters: { companies: ['\u0000\u0000'] } },
      ],
    ])('rejects %s with 400', async (_label, body) => {
      await http().put(`${BASE}/search-draft`).set(auth).send(body).expect(400);

      expect(service.put).not.toHaveBeenCalled();
    });
  });

  describe('POST search-draft/suggest', () => {
    it('returns 200 with the suggest response, with no request without a body', async () => {
      const res = await http()
        .post(`${BASE}/search-draft/suggest`)
        .set(auth)
        .expect(200);

      expect(service.suggest).toHaveBeenCalledWith(USER, undefined);
      expect(res.body.draft).toEqual(DRAFT);
    });

    it.each([
      [{}, undefined],
      [{ request: '  remote fintech roles ' }, 'remote fintech roles'],
    ])('passes %p as request %p', async (body, request) => {
      await http()
        .post(`${BASE}/search-draft/suggest`)
        .set(auth)
        .send(body)
        .expect(200);

      expect(service.suggest).toHaveBeenCalledWith(USER, request);
    });

    it('rejects a request over 300 characters with 400', async () => {
      await http()
        .post(`${BASE}/search-draft/suggest`)
        .set(auth)
        .send({ request: 'a'.repeat(301) })
        .expect(400);

      expect(service.suggest).not.toHaveBeenCalled();
    });
  });

  describe('POST queries/build', () => {
    it.each([
      [{}, undefined],
      [{ mode: 'seed' }, 'seed'],
      [{ mode: 'replace' }, 'replace'],
    ])('passes %p as mode %p and returns 200', async (body, mode) => {
      await http()
        .post(`${BASE}/queries/build`)
        .set(auth)
        .send(body)
        .expect(200);

      expect(service.build).toHaveBeenCalledWith(USER, mode);
    });

    it('rejects an unknown mode with 400', async () => {
      await http()
        .post(`${BASE}/queries/build`)
        .set(auth)
        .send({ mode: 'merge' })
        .expect(400);

      expect(service.build).not.toHaveBeenCalled();
    });
  });
});
