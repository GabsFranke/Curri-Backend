import { INestApplication, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { BoundedValidationPipe } from '../common/pipes/bounded-validation.pipe';
import { LoggerService } from '../logger/logger.service';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';

const TEST_JWT_SECRET = 'templates-controller-http-spec-secret';
const USER = 'auth0|user-a';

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

/** The gallery's requests as they arrive: the route, the query's parsing and the pipe of `main.ts`. */
describe('TemplatesController gallery list (HTTP)', () => {
  const token = new JwtService({ secret: TEST_JWT_SECRET }).sign({ sub: USER });
  const auth = { Authorization: `Bearer ${token}` };

  let app: INestApplication;
  let service: Record<
    | 'getTemplatesForUser'
    | 'getStylesInUse'
    | 'getMostUsedTemplates'
    | 'getTemplateById'
    | 'getTemplateRows',
    jest.Mock
  >;

  beforeEach(async () => {
    service = {
      getTemplatesForUser: jest.fn().mockResolvedValue({ data: [] }),
      getStylesInUse: jest
        .fn()
        .mockResolvedValue([{ id: 'modern', name: 'Modern', count: 3 }]),
      getMostUsedTemplates: jest
        .fn()
        .mockResolvedValue([{ id: 't1', cv_count: 2 }]),
      getTemplateById: jest.fn(),
      getTemplateRows: jest.fn().mockResolvedValue({
        rows: [],
        templates: [],
        totalRows: 0,
        nextOffset: null,
      }),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [TemplatesController],
      providers: [
        TestJwtStrategy,
        { provide: TemplatesService, useValue: service },
        { provide: LoggerService, useValue: { log: jest.fn() } },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(
      new BoundedValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('reads styles-in-use as its own route, not as a template id', async () => {
    const response = await request(app.getHttpServer())
      .get('/templates/styles-in-use')
      .set(auth)
      .expect(200);

    expect(response.body).toEqual([{ id: 'modern', name: 'Modern', count: 3 }]);
    expect(service.getStylesInUse).toHaveBeenCalledWith(USER);
    expect(service.getTemplateById).not.toHaveBeenCalled();
  });

  it('reads most-used as its own route, a plain array, with the default limit', async () => {
    const response = await request(app.getHttpServer())
      .get('/templates/most-used')
      .set(auth)
      .expect(200);

    expect(response.body).toEqual([{ id: 't1', cv_count: 2 }]);
    expect(service.getMostUsedTemplates).toHaveBeenCalledWith(
      USER,
      6,
      undefined,
    );
    expect(service.getTemplateById).not.toHaveBeenCalled();
  });

  it('passes the locale of most-used on', async () => {
    await request(app.getHttpServer())
      .get('/templates/most-used?locale=es')
      .set(auth)
      .expect(200);
    expect(service.getMostUsedTemplates).toHaveBeenCalledWith(USER, 6, 'es');
  });

  it('passes the limit of most-used on', async () => {
    await request(app.getHttpServer())
      .get('/templates/most-used?limit=12')
      .set(auth)
      .expect(200);
    expect(service.getMostUsedTemplates).toHaveBeenCalledWith(
      USER,
      12,
      undefined,
    );
  });

  it('asks for a login on most-used', async () => {
    await request(app.getHttpServer()).get('/templates/most-used').expect(401);
    expect(service.getMostUsedTemplates).not.toHaveBeenCalled();
  });

  it('asks for a login on styles-in-use', async () => {
    await request(app.getHttpServer())
      .get('/templates/styles-in-use')
      .expect(401);
    expect(service.getStylesInUse).not.toHaveBeenCalled();
  });

  it('passes the sort, the photo filter and every repeated styleId on', async () => {
    await request(app.getHttpServer())
      .get(
        '/templates?page=2&limit=24&group=everything&q=cv&sort=name_desc&photo=true&styleId=modern&styleId=ats',
      )
      .set(auth)
      .expect(200);

    expect(service.getTemplatesForUser).toHaveBeenCalledWith(
      USER,
      2,
      24,
      undefined,
      ['modern', 'ats'],
      'everything',
      'cv',
      { sort: 'name_desc', photo: true },
    );
  });

  it('reads rows as its own route, with the defaults and every repeated styleId', async () => {
    const response = await request(app.getHttpServer())
      .get(
        '/templates/rows?by=style&sort=name_asc&photo=true&styleId=modern&styleId=ats',
      )
      .set(auth)
      .expect(200);

    expect(response.body.nextOffset).toBeNull();
    expect(service.getTemplateRows).toHaveBeenCalledWith('style', {
      offset: 0,
      rows: 6,
      cards: 6,
      sort: 'name_asc',
      photo: true,
      styleIds: ['modern', 'ats'],
    });
    expect(service.getTemplateById).not.toHaveBeenCalled();
  });

  it('takes the rows numbers from the query', async () => {
    await request(app.getHttpServer())
      .get('/templates/rows?by=photo&offset=12&rows=3&cards=2')
      .set(auth)
      .expect(200);
    expect(service.getTemplateRows).toHaveBeenCalledWith(
      'photo',
      expect.objectContaining({ offset: 12, rows: 3, cards: 2 }),
    );
  });

  it('asks for a login on rows', async () => {
    await request(app.getHttpServer())
      .get('/templates/rows?by=style')
      .expect(401);
    expect(service.getTemplateRows).not.toHaveBeenCalled();
  });

  it('takes a single styleId as a list of one', async () => {
    await request(app.getHttpServer())
      .get('/templates?styleId=modern')
      .set(auth)
      .expect(200);

    expect(service.getTemplatesForUser.mock.calls[0][4]).toEqual(['modern']);
  });

  it('leaves the photo filter off for anything but true', async () => {
    await request(app.getHttpServer())
      .get('/templates?photo=false')
      .set(auth)
      .expect(200);

    expect(service.getTemplatesForUser.mock.calls[0][7]).toEqual({
      sort: undefined,
      photo: false,
    });
  });
});
