import {
  INestApplication,
  Injectable,
  InternalServerErrorException,
  ValidationPipe,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { CvBulkService } from './cv-bulk.service';
import { CvController } from './cv.controller';
import { CvLineRewriteService } from './cv-line-rewrite.service';
import { CvService } from './cv.service';

const TEST_JWT_SECRET = 'cv-bulk-controller-spec-secret';
const USER = 'auth0|user-a';
const URL = '/api/v1/cvs/bulk';
const CV_A = '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b';
const CV_B = '1c5a8d2f-3b4e-4f60-9bac-1d2e3f4a5b6c';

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

describe('CvController POST cvs/bulk (HTTP)', () => {
  const token = new JwtService({ secret: TEST_JWT_SECRET }).sign({ sub: USER });
  const auth = { Authorization: `Bearer ${token}` };
  const outcome = {
    succeeded: [CV_A],
    failed: [{ id: CV_B, reason: 'not_found' }],
  };

  let app: INestApplication;
  let bulk: { applyBulkAction: jest.Mock };

  beforeEach(async () => {
    bulk = {
      applyBulkAction: jest
        .fn()
        .mockResolvedValue({ success: true, data: outcome }),
    };
    const moduleRef = await Test.createTestingModule({
      // The app's global ThrottlerModule: the rewrite-line route's guard uses its storage.
      imports: [ThrottlerModule.forRoot([{ ttl: 1000, limit: 1000 }])],
      controllers: [CvController],
      providers: [
        TestJwtStrategy,
        { provide: CvService, useValue: {} },
        { provide: CvBulkService, useValue: bulk },
        { provide: CvLineRewriteService, useValue: {} },
      ],
    }).compile();

    // The same pipe, filter and prefix as `main.ts`.
    app = moduleRef.createNestApplication({ logger: false });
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

  afterEach(async () => {
    await app.close();
  });

  const post = (body: unknown) =>
    request(app.getHttpServer())
      .post(URL)
      .set(auth)
      .send(body as object);

  it('answers 200 with the outcome per CV, for the caller', async () => {
    const res = await post({ action: 'archive', ids: [CV_A, CV_B] }).expect(
      200,
    );

    expect(res.body).toEqual(outcome);
    expect(bulk.applyBulkAction).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ action: 'archive', ids: [CV_A, CV_B] }),
    );
  });

  it('trims the tags of a tag action', async () => {
    await post({
      action: 'add_tags',
      ids: [CV_A],
      tags: ['  backend ', 'remote'],
    }).expect(200);

    expect(bulk.applyBulkAction).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ tags: ['backend', 'remote'] }),
    );
  });

  it('answers 401 without a JWT', async () => {
    await request(app.getHttpServer())
      .post(URL)
      .send({ action: 'archive', ids: [CV_A] })
      .expect(401);

    expect(bulk.applyBulkAction).not.toHaveBeenCalled();
  });

  it('passes a failure of the whole request through', async () => {
    bulk.applyBulkAction.mockResolvedValueOnce({
      success: false,
      error: new InternalServerErrorException('Could not apply'),
    });

    await post({ action: 'favorite', ids: [CV_A] }).expect(500);
  });

  const hundredAndOne = Array.from({ length: 101 }, () => randomUUID());

  it.each([
    ['101 ids', { action: 'archive', ids: hundredAndOne }],
    ['no ids', { action: 'archive', ids: [] }],
    ['a repeated id', { action: 'archive', ids: [CV_A, CV_A] }],
    ['an id that is not a UUID', { action: 'archive', ids: ['cv-1'] }],
    ['an unknown action', { action: 'pin', ids: [CV_A] }],
    ['add_tags without tags', { action: 'add_tags', ids: [CV_A] }],
    [
      'remove_tags with no tags',
      { action: 'remove_tags', ids: [CV_A], tags: [] },
    ],
    ['tags with archive', { action: 'archive', ids: [CV_A], tags: ['x'] }],
    ['tags with delete', { action: 'delete', ids: [CV_A], tags: ['x'] }],
    ['a blank tag', { action: 'add_tags', ids: [CV_A], tags: ['   '] }],
    [
      'a tag over 50 chars',
      { action: 'add_tags', ids: [CV_A], tags: ['x'.repeat(51)] },
    ],
    [
      '21 tags',
      {
        action: 'add_tags',
        ids: [CV_A],
        tags: Array.from({ length: 21 }, (_v, i) => `tag-${i}`),
      },
    ],
    [
      'a property it does not know',
      { action: 'archive', ids: [CV_A], all: true },
    ],
  ])('answers 400 for %s', async (_label, body) => {
    await post(body).expect(400);

    expect(bulk.applyBulkAction).not.toHaveBeenCalled();
  });

  it.each([
    [
      'tags with a non-tag action',
      { action: 'favorite', ids: [CV_A], tags: ['x'] },
      'tags is only allowed for add_tags and remove_tags',
    ],
    [
      'a tag action without tags',
      { action: 'remove_tags', ids: [CV_A] },
      'tags is required for add_tags and remove_tags',
    ],
  ])('says why it rejects %s', async (_label, body, message) => {
    const res = await post(body).expect(400);

    expect(JSON.stringify(res.body)).toContain(message);
  });

  it('accepts 100 ids and 20 tags of 50 chars', async () => {
    await post({
      action: 'remove_tags',
      ids: hundredAndOne.slice(0, 100),
      tags: Array.from({ length: 20 }, (_v, i) => `${i}`.padStart(50, 'x')),
    }).expect(200);
  });
});
