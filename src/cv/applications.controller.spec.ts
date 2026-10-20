import { INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { ApplicationsController } from './applications.controller';
import { ApplicationsService } from './applications.service';

const TEST_JWT_SECRET = 'applications-controller-spec-secret';
const USER = 'auth0|user-a';
const APP_ID = '1c5a8d2f-3b4e-4f60-9bac-1d2e3f4a5b6c';
const POSTING_ID = '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b';
const URL = '/api/v1/applications';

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

describe('ApplicationsController (HTTP)', () => {
  const token = new JwtService({ secret: TEST_JWT_SECRET }).sign({ sub: USER });
  const auth = { Authorization: `Bearer ${token}` };

  let app: INestApplication;
  let service: Record<
    'createApplication' | 'listSavedJobs' | 'applyBulkAction',
    jest.Mock
  >;

  beforeEach(async () => {
    service = {
      createApplication: jest.fn(),
      listSavedJobs: jest.fn().mockResolvedValue([]),
      applyBulkAction: jest.fn().mockResolvedValue({
        succeeded: [APP_ID],
        failed: [],
        applications: [],
      }),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [ApplicationsController],
      providers: [
        TestJwtStrategy,
        { provide: ApplicationsService, useValue: service },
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

  const http = () => request(app.getHttpServer());
  const fromPosting = {
    posting_id: POSTING_ID,
    application_date: '2026-10-20',
  };

  it('answers 201 with a new application', async () => {
    service.createApplication.mockResolvedValue({
      application: { id: APP_ID },
      created: true,
    });

    const res = await http().post(URL).set(auth).send(fromPosting).expect(201);

    expect(res.body).toEqual({ id: APP_ID });
    expect(service.createApplication).toHaveBeenCalledWith(
      USER,
      expect.objectContaining(fromPosting),
    );
  });

  it('answers 200 with the application the caller already has for the posting', async () => {
    service.createApplication.mockResolvedValue({
      application: { id: APP_ID },
      created: false,
    });

    const res = await http().post(URL).set(auth).send(fromPosting).expect(200);

    expect(res.body).toEqual({ id: APP_ID });
  });

  it('routes GET saved-jobs to the saved jobs, not to an application id', async () => {
    await http().get(`${URL}/saved-jobs`).set(auth).expect(200);

    expect(service.listSavedJobs).toHaveBeenCalledWith(USER);
  });

  it('answers a bulk action with 200 and the outcome per id', async () => {
    const res = await http()
      .post(`${URL}/bulk`)
      .set(auth)
      .send({ action: 'move', ids: [APP_ID], status: 'OFFER' })
      .expect(200);

    expect(res.body).toEqual({
      succeeded: [APP_ID],
      failed: [],
      applications: [],
    });
    expect(service.applyBulkAction).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ action: 'move', ids: [APP_ID] }),
    );
  });
});
