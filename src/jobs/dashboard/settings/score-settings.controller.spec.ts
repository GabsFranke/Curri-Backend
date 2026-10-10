import { INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { ScoreSettingsController } from './score-settings.controller';
import { ScoreSettingsService } from './score-settings.service';

const TEST_JWT_SECRET = 'score-settings-controller-spec-secret';
const USER = 'auth0|user-a';
const BASE = '/api/v1/dashboard/jobs';

const SETTINGS = {
  autoScore: true,
  limitCents: 100,
  minLimitCents: 10,
  maxLimitCents: 500,
  maxJobsPerSearch: 200,
  updatedAt: null,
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

describe('ScoreSettingsController (HTTP)', () => {
  const token = new JwtService({ secret: TEST_JWT_SECRET }).sign({ sub: USER });
  const auth = { Authorization: `Bearer ${token}` };
  let app: INestApplication;
  let service: { get: jest.Mock; put: jest.Mock };

  beforeEach(async () => {
    service = {
      get: jest.fn().mockResolvedValue(SETTINGS),
      put: jest.fn().mockResolvedValue({
        ...SETTINGS,
        autoScore: false,
        cancelledRunIds: [],
      }),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [ScoreSettingsController],
      providers: [
        TestJwtStrategy,
        { provide: ScoreSettingsService, useValue: service },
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

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  it.each(['get', 'put'] as const)(
    '%s score-settings without a JWT is 401',
    async (method) => {
      await http()[method](`${BASE}/score-settings`).expect(401);
      expect(service.get).not.toHaveBeenCalled();
      expect(service.put).not.toHaveBeenCalled();
    },
  );

  it('reads the settings of the signed-in user', async () => {
    const response = await http()
      .get(`${BASE}/score-settings`)
      .set(auth)
      .expect(200);

    expect(response.body).toEqual(SETTINGS);
    expect(service.get).toHaveBeenCalledWith(USER);
  });

  it('saves the fields sent', async () => {
    await http()
      .put(`${BASE}/score-settings`)
      .set(auth)
      .send({ autoScore: false, limitCents: 250 })
      .expect(200);

    expect(service.put).toHaveBeenCalledWith(USER, {
      autoScore: false,
      limitCents: 250,
    });
  });

  it.each([
    { limitCents: 9 },
    { limitCents: 501 },
    { limitCents: 1.5 },
    { autoScore: 'sometimes' },
    { autoScore: true, colour: 'red' },
  ])('answers 400 for %p', async (body) => {
    await http().put(`${BASE}/score-settings`).set(auth).send(body).expect(400);
    expect(service.put).not.toHaveBeenCalled();
  });
});
