import { INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { InsufficientFundsException } from '../billing/billing.service';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { CvBulkService } from './cv-bulk.service';
import { CvController } from './cv.controller';
import {
  CvLineRewriteService,
  REWRITE_LINE_RATE_LIMIT,
} from './cv-line-rewrite.service';
import { CvService } from './cv.service';
import { REWRITE_INSTRUCTION_MAX_LENGTH } from './dto/rewrite-line.dto';

const TEST_JWT_SECRET = 'cv-rewrite-line-controller-spec-secret';
const USER = 'auth0|user-a';
const CV_ID = '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b';
const URL = `/api/v1/cvs/${CV_ID}/rewrite-line`;
const BODY = {
  path: 'experience.0.highlights.0',
  text: 'Built dashboards',
  instruction: 'shorter',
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

describe('CvController POST cvs/:id/rewrite-line (HTTP)', () => {
  const token = new JwtService({ secret: TEST_JWT_SECRET }).sign({ sub: USER });
  const auth = { Authorization: `Bearer ${token}` };

  let app: INestApplication;
  let rewrite: { rewrite: jest.Mock };

  beforeEach(async () => {
    rewrite = {
      rewrite: jest.fn().mockResolvedValue({ text: 'Built sales dashboards' }),
    };
    const moduleRef = await Test.createTestingModule({
      // The app's global ThrottlerModule: the route's own guard uses its storage.
      imports: [ThrottlerModule.forRoot([{ ttl: 1000, limit: 1000 }])],
      controllers: [CvController],
      providers: [
        TestJwtStrategy,
        { provide: CvService, useValue: {} },
        { provide: CvBulkService, useValue: {} },
        { provide: CvLineRewriteService, useValue: rewrite },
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

  it('answers 200 with the rewritten text, for the caller', async () => {
    const res = await post({ ...BODY, provider: 'bedrock' }).expect(200);

    expect(res.body).toEqual({ text: 'Built sales dashboards' });
    expect(rewrite.rewrite).toHaveBeenCalledWith(USER, CV_ID, {
      ...BODY,
      provider: 'bedrock',
    });
  });

  it(`takes a free-text instruction of ${REWRITE_INSTRUCTION_MAX_LENGTH} characters`, async () => {
    await post({
      ...BODY,
      instruction: 'x'.repeat(REWRITE_INSTRUCTION_MAX_LENGTH),
    }).expect(200);
  });

  it.each([
    [
      `an instruction over ${REWRITE_INSTRUCTION_MAX_LENGTH} characters`,
      { ...BODY, instruction: 'x'.repeat(REWRITE_INSTRUCTION_MAX_LENGTH + 1) },
    ],
    ['a blank instruction', { ...BODY, instruction: '   ' }],
    ['no instruction', { path: BODY.path, text: BODY.text }],
    ['blank text', { ...BODY, text: ' ' }],
    ['a path that is not a content path', { ...BODY, path: 'experience[0]' }],
    ['an unknown field', { ...BODY, cvId: CV_ID }],
  ])('answers 400 for %s', async (_case, body) => {
    await post(body).expect(400);

    expect(rewrite.rewrite).not.toHaveBeenCalled();
  });

  it('answers 400 for a CV id that is not a UUID', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/cvs/cv-1/rewrite-line')
      .set(auth)
      .send(BODY)
      .expect(400);
  });

  it('answers 401 without a JWT', async () => {
    await request(app.getHttpServer()).post(URL).send(BODY).expect(401);

    expect(rewrite.rewrite).not.toHaveBeenCalled();
  });

  it('answers 429 over the per-user limit, and counts each user on their own', async () => {
    for (let i = 0; i < REWRITE_LINE_RATE_LIMIT; i++) {
      await post(BODY).expect(200);
    }
    await post(BODY).expect(429);

    const other = new JwtService({ secret: TEST_JWT_SECRET }).sign({
      sub: 'auth0|user-b',
    });
    await request(app.getHttpServer())
      .post(URL)
      .set({ Authorization: `Bearer ${other}` })
      .send(BODY)
      .expect(200);
  });

  it('passes a 402 for a balance below the estimate through', async () => {
    rewrite.rewrite.mockRejectedValueOnce(new InsufficientFundsException(2, 1));

    await post(BODY).expect(402);
  });
});
