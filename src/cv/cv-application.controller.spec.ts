import { INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { ApplicationsService } from './applications.service';
import { CvApplicationController } from './cv-application.controller';

const TEST_JWT_SECRET = 'cv-application-controller-spec-secret';
const USER = 'auth0|user-a';
const CV_ID = '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b';
const APP_ID = '1c5a8d2f-3b4e-4f60-9bac-1d2e3f4a5b6c';
const URL = `/api/v1/cvs/${CV_ID}/applications`;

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

/**
 * The deprecated per-CV routes hand the CV of the URL to ApplicationsService,
 * which limits them to that CV's applications.
 */
describe('CvApplicationController (HTTP)', () => {
  const token = new JwtService({ secret: TEST_JWT_SECRET }).sign({ sub: USER });
  const auth = { Authorization: `Bearer ${token}` };

  let app: INestApplication;
  let service: Record<
    | 'createApplication'
    | 'listApplications'
    | 'updateApplication'
    | 'deleteApplication',
    jest.Mock
  >;

  beforeEach(async () => {
    service = {
      createApplication: jest
        .fn()
        .mockResolvedValue({ application: { id: APP_ID }, created: true }),
      listApplications: jest.fn().mockResolvedValue([]),
      updateApplication: jest.fn().mockResolvedValue({ id: APP_ID }),
      deleteApplication: jest.fn().mockResolvedValue(undefined),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [CvApplicationController],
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

  it('creates the application with the CV of the URL', async () => {
    await http()
      .post(URL)
      .set(auth)
      .send({ company_name: 'Acme', application_date: '2026-10-01' })
      .expect(201);

    expect(service.createApplication).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ company_name: 'Acme', cv_id: CV_ID }),
    );
  });

  it("lists the CV's applications", async () => {
    await http().get(URL).set(auth).expect(200);

    expect(service.listApplications).toHaveBeenCalledWith(USER, CV_ID);
  });

  it('updates within the CV of the URL', async () => {
    await http()
      .patch(`${URL}/${APP_ID}`)
      .set(auth)
      .send({ status: 'REJECTED' })
      .expect(200);

    expect(service.updateApplication).toHaveBeenCalledWith(
      USER,
      APP_ID,
      expect.objectContaining({ status: 'REJECTED' }),
      CV_ID,
    );
  });

  it('deletes within the CV of the URL', async () => {
    await http().delete(`${URL}/${APP_ID}`).set(auth).expect(204);

    expect(service.deleteApplication).toHaveBeenCalledWith(USER, APP_ID, CV_ID);
  });

  it('refuses a cv_id in the body: the URL names the CV', async () => {
    await http()
      .patch(`${URL}/${APP_ID}`)
      .set(auth)
      .send({ cv_id: CV_ID })
      .expect(400);

    expect(service.updateApplication).not.toHaveBeenCalled();
  });
});
