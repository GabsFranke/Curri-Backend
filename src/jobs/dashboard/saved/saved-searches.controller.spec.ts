import { INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { jobsHttpError } from '../../dto/jobs-http-errors';
import { SavedSearchesController } from './saved-searches.controller';
import { SavedSearchesService } from './saved-searches.service';

const TEST_JWT_SECRET = 'saved-searches-controller-spec-secret';
const USER = 'auth0|user-a';
const BASE = '/api/v1/dashboard/jobs';
const SEARCH_ID = '7f1c2a9e-0000-4000-8000-000000000001';

const SAVED = {
  id: SEARCH_ID,
  name: 'Remote React',
  queries: ['react developer'],
  filters: {},
  sort: 'found',
  aiQueryKeys: [],
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-02T10:00:00.000Z',
};

const DRAFT = {
  queries: ['react developer'],
  filters: {},
  sort: 'found',
  aiQueryKeys: [],
  updatedAt: '2026-10-03T10:00:00.000Z',
  providerRequests: 0,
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
    list: jest.fn().mockResolvedValue([SAVED]),
    upsertByName: jest.fn().mockResolvedValue(SAVED),
    delete: jest.fn().mockResolvedValue(undefined),
    apply: jest.fn().mockResolvedValue(DRAFT),
  };
}

/** The real controller with the same pipe, filter and prefix as `main.ts`. */
async function createApp(
  service: ReturnType<typeof createService>,
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    controllers: [SavedSearchesController],
    providers: [
      TestJwtStrategy,
      { provide: SavedSearchesService, useValue: service },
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

describe('SavedSearchesController (HTTP)', () => {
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

  it.each([
    ['GET', '/saved-searches'],
    ['POST', '/saved-searches'],
    ['DELETE', `/saved-searches/${SEARCH_ID}`],
    ['POST', `/saved-searches/${SEARCH_ID}/apply`],
  ])('%s %s returns 401 without a JWT', async (method, path) => {
    const url = `${BASE}${path}`;
    const req =
      method === 'GET'
        ? http().get(url)
        : method === 'POST'
          ? http().post(url).send({ name: 'x' })
          : http().delete(url);

    await req.expect(401);

    expect(service.list).not.toHaveBeenCalled();
    expect(service.upsertByName).not.toHaveBeenCalled();
    expect(service.delete).not.toHaveBeenCalled();
    expect(service.apply).not.toHaveBeenCalled();
  });

  it("GET saved-searches lists the caller's searches", async () => {
    const res = await http()
      .get(`${BASE}/saved-searches`)
      .set(auth)
      .expect(200);

    expect(service.list).toHaveBeenCalledWith(USER);
    expect(res.body).toEqual([SAVED]);
  });

  describe('POST saved-searches', () => {
    it('saves the draft under the trimmed name with 201', async () => {
      const res = await http()
        .post(`${BASE}/saved-searches`)
        .set(auth)
        .send({ name: '  Remote React  ' })
        .expect(201);

      expect(service.upsertByName).toHaveBeenCalledWith(USER, 'Remote React');
      expect(res.body).toEqual(SAVED);
    });

    it.each([
      ['an empty name', { name: '   ' }],
      ['an 81-char name', { name: 'x'.repeat(81) }],
      [
        'client-sent queries (the draft is the source)',
        { name: 'n', queries: ['react'] },
      ],
      ['no name', {}],
    ])('rejects %s with 400', async (_label, body) => {
      await http()
        .post(`${BASE}/saved-searches`)
        .set(auth)
        .send(body)
        .expect(400);

      expect(service.upsertByName).not.toHaveBeenCalled();
    });

    it('passes a DRAFT_EMPTY error through as 400 with its code', async () => {
      service.upsertByName.mockRejectedValue(
        jobsHttpError('DRAFT_EMPTY', 400, 'Add at least one search query.'),
      );

      const res = await http()
        .post(`${BASE}/saved-searches`)
        .set(auth)
        .send({ name: 'Empty' })
        .expect(400);

      expect(res.body.message).toEqual(
        expect.objectContaining({ code: 'DRAFT_EMPTY' }),
      );
    });
  });

  describe('DELETE saved-searches/:id', () => {
    it('deletes with 204', async () => {
      await http()
        .delete(`${BASE}/saved-searches/${SEARCH_ID}`)
        .set(auth)
        .expect(204);

      expect(service.delete).toHaveBeenCalledWith(USER, SEARCH_ID);
    });

    it('rejects a non-uuid id with 400', async () => {
      await http()
        .delete(`${BASE}/saved-searches/not-a-uuid`)
        .set(auth)
        .expect(400);

      expect(service.delete).not.toHaveBeenCalled();
    });
  });

  describe('POST saved-searches/:id/apply', () => {
    it('returns the new draft with 200', async () => {
      const res = await http()
        .post(`${BASE}/saved-searches/${SEARCH_ID}/apply`)
        .set(auth)
        .expect(200);

      expect(service.apply).toHaveBeenCalledWith(USER, SEARCH_ID);
      expect(res.body).toEqual(DRAFT);
    });

    it('rejects a non-uuid id with 400', async () => {
      await http()
        .post(`${BASE}/saved-searches/not-a-uuid/apply`)
        .set(auth)
        .expect(400);

      expect(service.apply).not.toHaveBeenCalled();
    });
  });
});
