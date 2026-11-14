import {
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { JwksService } from '../auth/jwks.service';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { CustomThrottlerGuard } from '../common/guards/throttle.guard';
import { JOBS_SSR_KEY_HEADER } from '../jobs/public/public-throttle.util';
import {
  PUBLIC_TEMPLATE_IMAGE_CACHE_CONTROL,
  PUBLIC_TEMPLATES_CACHE_CONTROL,
  PublicTemplatesController,
} from './public-templates.controller';
import { PublicTemplatesService } from './public-templates.service';

/** Same pipeline as `main.ts` (pipe options, filter, prefix) plus the global throttler guard, and no JWT guard. */
async function createApp(
  service: { list: jest.Mock; findOne: jest.Mock; imageLocation: jest.Mock },
  throttlers: Parameters<typeof ThrottlerModule.forRoot>[0] = [
    { name: 'long', ttl: 60_000, limit: 200 },
  ],
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot(throttlers)],
    controllers: [PublicTemplatesController],
    providers: [
      { provide: APP_GUARD, useClass: CustomThrottlerGuard },
      { provide: JwksService, useValue: { isKnownKey: () => false } },
      { provide: ConfigService, useValue: { get: () => undefined } },
      { provide: PublicTemplatesService, useValue: service },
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

describe('PublicTemplatesController (HTTP)', () => {
  let app: INestApplication;
  let service: {
    list: jest.Mock;
    findOne: jest.Mock;
    imageLocation: jest.Mock;
  };

  beforeEach(async () => {
    service = {
      list: jest.fn().mockResolvedValue({ data: [], total: 0 }),
      findOne: jest.fn(),
      imageLocation: jest.fn(),
    };
    app = await createApp(service);
  });

  afterEach(async () => {
    await app.close();
  });

  describe('GET /public/templates', () => {
    it('answers without a login, with the public Cache-Control', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/public/templates')
        .expect(200);

      expect(res.body).toEqual({ data: [], total: 0 });
      expect(res.headers['cache-control']).toBe(PUBLIC_TEMPLATES_CACHE_CONTROL);
      expect(service.list).toHaveBeenCalledWith(
        undefined,
        undefined,
        undefined,
      );
    });

    it('takes a limit of 1 to 24 and refuses the rest', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/public/templates?limit=24')
        .expect(200);
      expect(service.list).toHaveBeenLastCalledWith(24, undefined, undefined);

      for (const limit of ['25', '0', '-1', 'x']) {
        await request(app.getHttpServer())
          .get(`/api/v1/public/templates?limit=${limit}`)
          .expect(400);
      }
    });

    it('passes the locale on', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/public/templates?locale=es')
        .expect(200);
      expect(service.list).toHaveBeenLastCalledWith(undefined, undefined, 'es');
    });

    it('takes an offset of 0 or more and refuses the rest', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/public/templates?limit=24&offset=24')
        .expect(200);
      expect(service.list).toHaveBeenLastCalledWith(24, 24, undefined);

      for (const offset of ['-1', '1.5', 'x']) {
        await request(app.getHttpServer())
          .get(`/api/v1/public/templates?offset=${offset}`)
          .expect(400);
      }
    });

    it('refuses other parameters', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/public/templates?group=ats')
        .expect(400);
    });

    it('sets no Cache-Control on an error', async () => {
      service.list.mockRejectedValue(new Error('down'));

      const res = await request(app.getHttpServer())
        .get('/api/v1/public/templates')
        .expect(500);

      expect(res.headers['cache-control']).toBeUndefined();
    });
  });

  describe('GET /public/templates/:key', () => {
    it('answers one template without a login, with the public Cache-Control', async () => {
      const template = { id: 't1', key: 'modern', name: 'Modern' };
      service.findOne.mockResolvedValue(template);

      const res = await request(app.getHttpServer())
        .get('/api/v1/public/templates/modern')
        .expect(200);

      expect(res.body).toEqual(template);
      expect(res.headers['cache-control']).toBe(PUBLIC_TEMPLATES_CACHE_CONTROL);
      expect(service.findOne).toHaveBeenCalledWith('modern', undefined);
    });

    it('passes the locale on', async () => {
      service.findOne.mockResolvedValue({ id: 't1' });

      await request(app.getHttpServer())
        .get('/api/v1/public/templates/modern?locale=pt')
        .expect(200);

      expect(service.findOne).toHaveBeenCalledWith('modern', 'pt');
    });

    it('answers 404 with no Cache-Control for a template the service refuses', async () => {
      service.findOne.mockRejectedValue(new NotFoundException());

      const res = await request(app.getHttpServer())
        .get('/api/v1/public/templates/nope')
        .expect(404);

      expect(res.headers['cache-control']).toBeUndefined();
    });
  });

  describe('GET /public/templates/images/:key/:file', () => {
    it('redirects to the stored file with a 50-minute Cache-Control', async () => {
      service.imageLocation.mockResolvedValue('https://storage.test/card.webp');

      const res = await request(app.getHttpServer())
        .get('/api/v1/public/templates/images/modern/card.webp')
        .expect(302);

      expect(res.headers.location).toBe('https://storage.test/card.webp');
      expect(res.headers['cache-control']).toBe(
        PUBLIC_TEMPLATE_IMAGE_CACHE_CONTROL,
      );
      expect(PUBLIC_TEMPLATE_IMAGE_CACHE_CONTROL).toBe('public, max-age=3000');
      expect(service.imageLocation).toHaveBeenCalledWith('modern', 'card.webp');
    });

    it('answers 404 for an image the service refuses', async () => {
      service.imageLocation.mockRejectedValue(new NotFoundException());

      const res = await request(app.getHttpServer())
        .get('/api/v1/public/templates/images/modern/secret.html')
        .expect(404);

      expect(res.headers.location).toBeUndefined();
    });

    it('is not throttled, however many images a page loads', async () => {
      await app.close();
      service.imageLocation.mockResolvedValue('https://storage.test/x.webp');
      app = await createApp(service, [
        { name: 'short', ttl: 60_000, limit: 1 },
        { name: 'medium', ttl: 60_000, limit: 1 },
        { name: 'long', ttl: 60_000, limit: 1 },
      ]);

      for (let i = 0; i < 5; i += 1) {
        await request(app.getHttpServer())
          .get('/api/v1/public/templates/images/modern/card.webp')
          .expect(302);
      }
    });
  });

  describe('rate limits', () => {
    // `short` allows 2 requests, so a throttled route answers the third with 429.
    const STRICT = [
      { name: 'short', ttl: 60_000, limit: 2 },
      { name: 'medium', ttl: 60_000, limit: 1_000 },
      { name: 'long', ttl: 60_000, limit: 1_000 },
    ];
    const SSR_KEY = 'ssr-key-0123456789abcdef0123456789abcdef';

    beforeEach(async () => {
      await app.close();
      service.findOne.mockResolvedValue({ key: 'modern' });
      app = await createApp(service, STRICT);
    });

    afterEach(() => {
      delete process.env.JOBS_SSR_SHARED_KEY;
    });

    /** Statuses of `times` GETs, with `x-curri-ssr-key: ssrKey` when given. */
    const statuses = async (path: string, times: number, ssrKey?: string) => {
      const result: number[] = [];
      for (let i = 0; i < times; i++) {
        const req = request(app.getHttpServer()).get(path);
        if (ssrKey !== undefined) {
          req.set(JOBS_SSR_KEY_HEADER, ssrKey);
        }
        result.push((await req).status);
      }
      return result;
    };

    it('throttles the list and one template for a visitor', async () => {
      expect(await statuses('/api/v1/public/templates', 3)).toEqual([
        200, 200, 429,
      ]);
      expect(await statuses('/api/v1/public/templates/modern', 3)).toEqual([
        200, 200, 429,
      ]);
    });

    // Every visitor's read reaches the backend from the one Next server, so
    // a limit there would refuse the whole site at once.
    it('never throttles them for the SSR server (a valid key)', async () => {
      process.env.JOBS_SSR_SHARED_KEY = SSR_KEY;

      expect(
        await statuses('/api/v1/public/templates?offset=24', 6, SSR_KEY),
      ).toEqual(Array(6).fill(200));
      expect(
        await statuses('/api/v1/public/templates/modern', 6, SSR_KEY),
      ).toEqual(Array(6).fill(200));
    });

    it('throttles a wrong SSR key', async () => {
      process.env.JOBS_SSR_SHARED_KEY = SSR_KEY;

      expect(
        await statuses('/api/v1/public/templates/modern', 3, 'wrong-key'),
      ).toEqual([200, 200, 429]);
    });
  });
});
