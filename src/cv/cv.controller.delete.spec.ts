import {
  INestApplication,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { failure, success } from '../common/types/result.type';
import { CvBulkService } from './cv-bulk.service';
import { CvController } from './cv.controller';
import { CvLineRewriteService } from './cv-line-rewrite.service';
import { CvService } from './cv.service';

const TEST_JWT_SECRET = 'cv-delete-controller-spec-secret';
const USER = 'auth0|user-a';
const CV_ID = '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b';
const URL = `/api/v1/cvs/${CV_ID}`;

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

describe('CvController DELETE cvs/:id (HTTP)', () => {
  const token = new JwtService({ secret: TEST_JWT_SECRET }).sign({ sub: USER });
  const auth = { Authorization: `Bearer ${token}` };

  let app: INestApplication;
  let cvService: { deleteCv: jest.Mock };

  beforeEach(async () => {
    cvService = { deleteCv: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 1000, limit: 1000 }])],
      controllers: [CvController],
      providers: [
        TestJwtStrategy,
        { provide: CvService, useValue: cvService },
        { provide: CvBulkService, useValue: {} },
        { provide: CvLineRewriteService, useValue: {} },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost)));
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('answers 204 when the CV was deleted', async () => {
    cvService.deleteCv.mockResolvedValue(success(undefined));

    await request(app.getHttpServer()).delete(URL).set(auth).expect(204);

    expect(cvService.deleteCv).toHaveBeenCalledWith(USER, CV_ID);
  });

  it('answers 404 for a CV that is not found or not the caller', async () => {
    cvService.deleteCv.mockResolvedValue(
      failure(new NotFoundException('CV not found')),
    );

    await request(app.getHttpServer()).delete(URL).set(auth).expect(404);
  });

  it('answers 500 when the delete fails', async () => {
    cvService.deleteCv.mockResolvedValue(
      failure(new InternalServerErrorException('Could not delete')),
    );

    await request(app.getHttpServer()).delete(URL).set(auth).expect(500);
  });
});
