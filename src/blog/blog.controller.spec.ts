import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  INestApplication,
  NotFoundException,
  ServiceUnavailableException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { CustomThrottlerGuard } from '../common/guards/throttle.guard';
import { JwksService } from '../auth/jwks.service';
import { LoggerService } from '../logger/logger.service';
import {
  BLOG_IMAGE_REDIRECT_CACHE_CONTROL,
  BlogController,
} from './blog.controller';
import { BlogPublishKeyGuard } from './blog-publish-key.guard';
import { BlogReportService } from './blog-report.service';
import { BlogService } from './blog.service';
import { JOBS_SSR_KEY_HEADER } from '../jobs/public/public-throttle.util';

const KEY = 'test-blog-key-0123456789abcdef0123456789abcdef';

const POST = {
  slug: 'tailor-a-cv',
  title: 'Tailor a CV',
  description: 'How to tailor a CV.',
  excerpt: 'A short guide.',
  bodyMarkdown: 'Pick the job first, then the CV.',
  coverImage: 'editor.png',
  images: [{ file: 'editor.png', alt: 'The editor', width: 1440, height: 900 }],
};

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

type BlogServiceMock = {
  list: jest.Mock;
  get: jest.Mock;
  imageLocation: jest.Mock;
  create: jest.Mock;
  update: jest.Mock;
  remove: jest.Mock;
  putTranslation: jest.Mock;
  removeTranslation: jest.Mock;
  missingTranslations: jest.Mock;
};

/** Same pipeline as `main.ts` (pipe options, filter, prefix) plus the global throttler guard. */
async function createApp(
  blogService: BlogServiceMock,
  publishKey: () => string | undefined,
  throttlers: Parameters<typeof ThrottlerModule.forRoot>[0] = [
    { name: 'long', ttl: 60_000, limit: 200 },
  ],
  reportService: { send: jest.Mock; list: jest.Mock } = {
    send: jest.fn(),
    list: jest.fn(),
  },
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot(throttlers)],
    controllers: [BlogController],
    providers: [
      { provide: APP_GUARD, useClass: CustomThrottlerGuard },
      // What the guard gets from the global AuthModule in the app
      { provide: JwksService, useValue: { isKnownKey: () => false } },
      { provide: ConfigService, useValue: { get: () => undefined } },
      { provide: BlogService, useValue: blogService },
      { provide: BlogReportService, useValue: reportService },
      {
        provide: ConfigService,
        useValue: {
          get: (name: string) =>
            name === 'BLOG_PUBLISH_API_KEY' ? publishKey() : undefined,
        },
      },
      { provide: LoggerService, useValue: { warn: jest.fn() } },
      BlogPublishKeyGuard,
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

describe('BlogController (HTTP)', () => {
  let app: INestApplication;
  let blogService: BlogServiceMock;
  let reportService: { send: jest.Mock; list: jest.Mock };
  let publishKey: string | undefined;

  beforeEach(async () => {
    publishKey = KEY;
    blogService = {
      list: jest
        .fn()
        .mockResolvedValue({ items: [], page: 1, pageSize: 12, total: 0 }),
      get: jest.fn(),
      imageLocation: jest.fn(),
      create: jest
        .fn()
        .mockResolvedValue({ slug: 'tailor-a-cv', url: '/blog/tailor-a-cv' }),
      update: jest
        .fn()
        .mockResolvedValue({ slug: 'tailor-a-cv', url: '/blog/tailor-a-cv' }),
      remove: jest.fn().mockResolvedValue(undefined),
      putTranslation: jest.fn().mockResolvedValue({
        slug: 'tailor-a-cv',
        language: 'es',
        url: 'https://curri-ai.com/es/blog/tailor-a-cv',
      }),
      removeTranslation: jest.fn().mockResolvedValue(undefined),
      missingTranslations: jest.fn().mockResolvedValue([]),
    };
    reportService = {
      send: jest.fn().mockResolvedValue({ sent: true }),
      list: jest.fn().mockResolvedValue({ items: [] }),
    };
    app = await createApp(
      blogService,
      () => publishKey,
      undefined,
      reportService,
    );
  });

  afterEach(async () => {
    await app.close();
  });

  const server = () => app.getHttpServer();

  const publish = (post: unknown = POST, auth = `Bearer ${KEY}`) =>
    request(server())
      .post('/api/v1/blog/posts')
      .set('Authorization', auth)
      .field('post', typeof post === 'string' ? post : JSON.stringify(post))
      .attach('images', PNG, {
        filename: 'editor.png',
        contentType: 'image/png',
      });

  describe('GET /blog/posts', () => {
    it('lists page 1 of 12 by default, without a login', async () => {
      const res = await request(server()).get('/api/v1/blog/posts').expect(200);

      expect(res.body).toEqual({ items: [], page: 1, pageSize: 12, total: 0 });
      expect(blogService.list).toHaveBeenCalledWith(1, 12, [], undefined);
    });

    it('takes page and pageSize, and refuses a pageSize over 50', async () => {
      await request(server())
        .get('/api/v1/blog/posts?page=2&pageSize=50')
        .expect(200);
      expect(blogService.list).toHaveBeenCalledWith(2, 50, [], undefined);

      await request(server()).get('/api/v1/blog/posts?pageSize=51').expect(400);
      await request(server()).get('/api/v1/blog/posts?page=0').expect(400);
    });

    it('searches the words of q, and ignores a blank q', async () => {
      await request(server())
        .get('/api/v1/blog/posts')
        .query({ q: '  ATS  resume ', page: 2 })
        .expect(200);
      expect(blogService.list).toHaveBeenLastCalledWith(
        2,
        12,
        ['ATS', 'resume'],
        undefined,
      );

      await request(server())
        .get('/api/v1/blog/posts')
        .query({ q: '   ' })
        .expect(200);
      expect(blogService.list).toHaveBeenLastCalledWith(1, 12, [], undefined);
    });

    it('lists the posts of ?language, and refuses a language that is not a site language', async () => {
      await request(server())
        .get('/api/v1/blog/posts?language=es&page=2')
        .expect(200);
      expect(blogService.list).toHaveBeenLastCalledWith(2, 12, [], 'es');

      await request(server()).get('/api/v1/blog/posts?language=xx').expect(400);
      await request(server()).get('/api/v1/blog/posts?language=').expect(400);
    });

    it('answers 400 for a q over 200 characters or 10 words', async () => {
      const tooLong = await request(server())
        .get('/api/v1/blog/posts')
        .query({ q: 'x'.repeat(201) })
        .expect(400);
      const tooMany = await request(server())
        .get('/api/v1/blog/posts')
        .query({ q: 'a b c d e f g h i j k' })
        .expect(400);

      expect(JSON.stringify(tooLong.body)).toContain('q must be shorter');
      expect(JSON.stringify(tooMany.body)).toContain(
        'q must have at most 10 words',
      );
      expect(blogService.list).not.toHaveBeenCalled();
    });
  });

  describe('GET /blog/posts/:slug', () => {
    it('returns the post', async () => {
      blogService.get.mockResolvedValue({ slug: 'tailor-a-cv' });

      const res = await request(server())
        .get('/api/v1/blog/posts/tailor-a-cv')
        .expect(200);

      expect(res.body).toEqual({ slug: 'tailor-a-cv' });
      expect(blogService.get).toHaveBeenCalledWith('tailor-a-cv', undefined);
    });

    it('gets the version in ?language, and refuses a language that is not a site language', async () => {
      blogService.get.mockResolvedValue({ slug: 'tailor-a-cv' });

      await request(server())
        .get('/api/v1/blog/posts/tailor-a-cv?language=pt')
        .expect(200);
      expect(blogService.get).toHaveBeenCalledWith('tailor-a-cv', 'pt');

      await request(server())
        .get('/api/v1/blog/posts/tailor-a-cv?language=klingon')
        .expect(400);
    });

    it('answers 404 for an unknown slug', async () => {
      blogService.get.mockRejectedValue(new NotFoundException());

      await request(server()).get('/api/v1/blog/posts/missing').expect(404);
    });
  });

  describe('GET /blog/images/:slug/:file', () => {
    it('redirects to the stored file with a 50-minute Cache-Control', async () => {
      blogService.imageLocation.mockResolvedValue(
        'https://api.curri-ai.com/static/blog/tailor-a-cv/id/editor.png',
      );

      const res = await request(server())
        .get('/api/v1/blog/images/tailor-a-cv/editor.png')
        .expect(302);

      expect(res.headers.location).toBe(
        'https://api.curri-ai.com/static/blog/tailor-a-cv/id/editor.png',
      );
      expect(res.headers['cache-control']).toBe(
        BLOG_IMAGE_REDIRECT_CACHE_CONTROL,
      );
      expect(blogService.imageLocation).toHaveBeenCalledWith(
        'tailor-a-cv',
        'editor.png',
      );
    });

    it('answers 404 for an image not on that post', async () => {
      blogService.imageLocation.mockRejectedValue(new NotFoundException());

      const res = await request(server())
        .get('/api/v1/blog/images/tailor-a-cv/other.png')
        .expect(404);
      expect(res.headers.location).toBeUndefined();
    });
  });

  describe('POST /blog/posts', () => {
    it('publishes with the key: 201 and the post URL', async () => {
      const res = await publish().expect(201);

      expect(res.body).toEqual({
        slug: 'tailor-a-cv',
        url: '/blog/tailor-a-cv',
      });
      const [post, files] = blogService.create.mock.calls[0];
      expect(post).toEqual(POST);
      expect(files).toHaveLength(1);
      expect(files[0]).toMatchObject({
        fieldname: 'images',
        originalname: 'editor.png',
        mimetype: 'image/png',
        size: PNG.length,
      });
      expect(Buffer.compare(files[0].buffer, PNG)).toBe(0);
    });

    it('answers 401 without the header, with another scheme or a wrong key', async () => {
      await request(server())
        .post('/api/v1/blog/posts')
        .field('post', JSON.stringify(POST))
        .expect(401);
      await publish(POST, `Basic ${KEY}`).expect(401);
      await publish(POST, 'Bearer wrong-key').expect(401);

      expect(blogService.create).not.toHaveBeenCalled();
    });

    it('answers 401 to everyone when BLOG_PUBLISH_API_KEY is unset', async () => {
      publishKey = undefined;

      await publish().expect(401);
      expect(blogService.create).not.toHaveBeenCalled();
    });

    it('answers 400 for a missing, malformed or invalid post field', async () => {
      await request(server())
        .post('/api/v1/blog/posts')
        .set('Authorization', `Bearer ${KEY}`)
        .attach('images', PNG, 'editor.png')
        .expect(400);
      await publish('{not json').expect(400);
      await publish({ ...POST, slug: 'Not A Slug' }).expect(400);

      expect(blogService.create).not.toHaveBeenCalled();
    });

    it('answers 400, not 413, for an image over 5 MB', async () => {
      const res = await request(server())
        .post('/api/v1/blog/posts')
        .set('Authorization', `Bearer ${KEY}`)
        .field('post', JSON.stringify(POST))
        .attach('images', Buffer.alloc(5 * 1024 * 1024 + 1), {
          filename: 'editor.png',
          contentType: 'image/png',
        })
        .expect(400);

      expect(res.body.message).toMatchObject({
        message: 'Each image must be at most 5 MB',
      });
      expect(blogService.create).not.toHaveBeenCalled();
    });

    it('answers 400 for more than 20 images', async () => {
      let req = request(server())
        .post('/api/v1/blog/posts')
        .set('Authorization', `Bearer ${KEY}`)
        .field('post', JSON.stringify(POST));
      for (let i = 0; i < 21; i++) {
        req = req.attach('images', PNG, {
          filename: `shot-${i}.png`,
          contentType: 'image/png',
        });
      }

      await req.expect(400);
      expect(blogService.create).not.toHaveBeenCalled();
    });

    it("passes the service's 409 for a duplicate slug through", async () => {
      blogService.create.mockRejectedValue(new ConflictException());

      await publish().expect(409);
    });
  });

  describe('PUT /blog/posts/:slug', () => {
    const replace = (
      post: unknown = POST,
      auth = `Bearer ${KEY}`,
      slug = 'tailor-a-cv',
    ) =>
      request(server())
        .put(`/api/v1/blog/posts/${slug}`)
        .set('Authorization', auth)
        .field('post', typeof post === 'string' ? post : JSON.stringify(post))
        .attach('images', PNG, {
          filename: 'editor.png',
          contentType: 'image/png',
        });

    it('replaces with the key: 200 and the post URL', async () => {
      const res = await replace().expect(200);

      expect(res.body).toEqual({
        slug: 'tailor-a-cv',
        url: '/blog/tailor-a-cv',
      });
      const [slug, post, files] = blogService.update.mock.calls[0];
      expect(slug).toBe('tailor-a-cv');
      expect(post).toEqual(POST);
      expect(files).toHaveLength(1);
      expect(files[0]).toMatchObject({
        fieldname: 'images',
        originalname: 'editor.png',
        mimetype: 'image/png',
        size: PNG.length,
      });
      expect(Buffer.compare(files[0].buffer, PNG)).toBe(0);
      expect(blogService.create).not.toHaveBeenCalled();
    });

    it("leaves the slug check to the service: the URL's slug and the post go as sent", async () => {
      await replace(POST, `Bearer ${KEY}`, 'another-post').expect(200);

      expect(blogService.update).toHaveBeenCalledWith(
        'another-post',
        POST,
        expect.any(Array),
      );
    });

    it('answers 401 without the header, with another scheme, a wrong key or while the key is unset', async () => {
      await request(server())
        .put('/api/v1/blog/posts/tailor-a-cv')
        .field('post', JSON.stringify(POST))
        .expect(401);
      await replace(POST, `Basic ${KEY}`).expect(401);
      await replace(POST, 'Bearer wrong-key').expect(401);
      publishKey = undefined;
      await replace().expect(401);

      expect(blogService.update).not.toHaveBeenCalled();
    });

    it('answers 400 for a missing, malformed or invalid post field', async () => {
      await request(server())
        .put('/api/v1/blog/posts/tailor-a-cv')
        .set('Authorization', `Bearer ${KEY}`)
        .attach('images', PNG, 'editor.png')
        .expect(400);
      await replace('{not json').expect(400);
      await replace({ ...POST, title: '' }).expect(400);

      expect(blogService.update).not.toHaveBeenCalled();
    });

    it('answers 400, not 413, for an image over 5 MB', async () => {
      const res = await request(server())
        .put('/api/v1/blog/posts/tailor-a-cv')
        .set('Authorization', `Bearer ${KEY}`)
        .field('post', JSON.stringify(POST))
        .attach('images', Buffer.alloc(5 * 1024 * 1024 + 1), {
          filename: 'editor.png',
          contentType: 'image/png',
        })
        .expect(400);

      expect(res.body.message).toMatchObject({
        message: 'Each image must be at most 5 MB',
      });
      expect(blogService.update).not.toHaveBeenCalled();
    });

    it("passes the service's 400 and 404 through", async () => {
      blogService.update.mockRejectedValueOnce(new BadRequestException());
      await replace().expect(400);

      blogService.update.mockRejectedValueOnce(new NotFoundException());
      await replace().expect(404);
    });
  });

  describe('POST /blog/posts/:slug/report', () => {
    const report = (body: unknown, auth = `Bearer ${KEY}`) =>
      request(server())
        .post('/api/v1/blog/posts/tailor-a-cv/report')
        .set('Authorization', auth)
        .send(body as object);

    it('sends the report with the key: 202 { sent: true }', async () => {
      const res = await report({ markdown: '# Report' }).expect(202);

      expect(res.body).toEqual({ sent: true });
      expect(reportService.send).toHaveBeenCalledWith(
        'tailor-a-cv',
        '# Report',
      );
    });

    it('passes the preview URL of a test-account message through', async () => {
      reportService.send.mockResolvedValue({
        sent: true,
        previewUrl: 'https://ethereal.email/message/abc',
      });

      const res = await report({ markdown: '# Report' }).expect(202);

      expect(res.body).toEqual({
        sent: true,
        previewUrl: 'https://ethereal.email/message/abc',
      });
    });

    it('answers 401 without the key, with a wrong one, or while the key is unset', async () => {
      await request(server())
        .post('/api/v1/blog/posts/tailor-a-cv/report')
        .send({ markdown: '# Report' })
        .expect(401);
      await report({ markdown: '# Report' }, 'Bearer wrong-key').expect(401);
      publishKey = undefined;
      await report({ markdown: '# Report' }).expect(401);

      expect(reportService.send).not.toHaveBeenCalled();
    });

    it('answers 400 for missing, empty or too long markdown, and for a recipient in the body', async () => {
      await report({}).expect(400);
      await report({ markdown: '' }).expect(400);
      await report({ markdown: 'x'.repeat(50_001) }).expect(400);
      await report({
        markdown: '# Report',
        to: 'someone@example.com',
      }).expect(400);
      await report({ markdown: 'x'.repeat(50_000) }).expect(202);

      expect(reportService.send).toHaveBeenCalledTimes(1);
    });

    it("passes the service's 404, 503 and 502 through", async () => {
      reportService.send.mockRejectedValueOnce(new NotFoundException());
      await report({ markdown: '# Report' }).expect(404);

      reportService.send.mockRejectedValueOnce(
        new ServiceUnavailableException(),
      );
      await report({ markdown: '# Report' }).expect(503);

      reportService.send.mockRejectedValueOnce(new BadGatewayException());
      await report({ markdown: '# Report' }).expect(502);
    });
  });

  describe('GET /blog/reports', () => {
    const reports = (query = '', auth = `Bearer ${KEY}`) =>
      request(server())
        .get(`/api/v1/blog/reports${query}`)
        .set('Authorization', auth);

    it('lists the latest 20 reports with the key, or as many as limit asks', async () => {
      const items = [
        {
          slug: 'tailor-a-cv',
          title: 'Tailor a CV',
          publishedAt: '2026-10-20T10:00:00.000Z',
          reportedAt: '2026-10-20T10:05:00.000Z',
          markdown: '# Report',
        },
      ];
      reportService.list.mockResolvedValue({ items });

      const res = await reports().expect(200);
      expect(res.body).toEqual({ items });
      expect(reportService.list).toHaveBeenCalledWith(20);

      await reports('?limit=5').expect(200);
      expect(reportService.list).toHaveBeenLastCalledWith(5);
    });

    it('answers 400 for a limit outside 1 to 50', async () => {
      await reports('?limit=0').expect(400);
      await reports('?limit=51').expect(400);
      expect(reportService.list).not.toHaveBeenCalled();
    });

    it('answers 401 without the key, with a wrong one, or while the key is unset', async () => {
      await request(server()).get('/api/v1/blog/reports').expect(401);
      await reports('', 'Bearer wrong-key').expect(401);
      publishKey = undefined;
      await reports().expect(401);

      expect(reportService.list).not.toHaveBeenCalled();
    });
  });

  describe('DELETE /blog/posts/:slug', () => {
    it('deletes with the key: 204', async () => {
      await request(server())
        .delete('/api/v1/blog/posts/tailor-a-cv')
        .set('Authorization', `Bearer ${KEY}`)
        .expect(204);

      expect(blogService.remove).toHaveBeenCalledWith('tailor-a-cv');
    });

    it('answers 401 without the key, and 404 for an unknown slug', async () => {
      await request(server())
        .delete('/api/v1/blog/posts/tailor-a-cv')
        .expect(401);
      expect(blogService.remove).not.toHaveBeenCalled();

      blogService.remove.mockRejectedValue(new NotFoundException());
      await request(server())
        .delete('/api/v1/blog/posts/missing')
        .set('Authorization', `Bearer ${KEY}`)
        .expect(404);
    });
  });

  describe('translations', () => {
    const TRANSLATION = {
      title: 'Como adaptar un CV',
      description: 'Adapta un CV a una oferta.',
      excerpt: 'Una guia corta.',
      body_markdown: 'Elige primero el empleo.',
    };
    const put = (language = 'es', body: unknown = TRANSLATION, auth = KEY) =>
      request(server())
        .put(`/api/v1/blog/posts/tailor-a-cv/translations/${language}`)
        .set('Authorization', `Bearer ${auth}`)
        .send(body as object);

    it('PUT passes the language and the body to the service and returns its answer', async () => {
      const res = await put().expect(200);

      expect(res.body).toEqual({
        slug: 'tailor-a-cv',
        language: 'es',
        url: 'https://curri-ai.com/es/blog/tailor-a-cv',
      });
      expect(blogService.putTranslation).toHaveBeenCalledWith(
        'tailor-a-cv',
        'es',
        TRANSLATION,
      );
    });

    it('PUT answers 401 without the key and 400 for an invalid body', async () => {
      await request(server())
        .put('/api/v1/blog/posts/tailor-a-cv/translations/es')
        .send(TRANSLATION)
        .expect(401);
      await put('es', { ...TRANSLATION, title: '' }).expect(400);
      await put('es', { ...TRANSLATION, extra: 1 }).expect(400);
      const { body_markdown, ...noBody } = TRANSLATION;
      await put('es', noBody).expect(400);
      expect(blogService.putTranslation).not.toHaveBeenCalled();
    });

    it('PUT answers the service errors: 400 for a bad language, 404 without the original', async () => {
      blogService.putTranslation.mockRejectedValueOnce(
        new BadRequestException(),
      );
      await put('en').expect(400);
      blogService.putTranslation.mockRejectedValueOnce(new NotFoundException());
      await put().expect(404);
    });

    it('DELETE removes the translation with the key', async () => {
      await request(server())
        .delete('/api/v1/blog/posts/tailor-a-cv/translations/es')
        .expect(401);
      await request(server())
        .delete('/api/v1/blog/posts/tailor-a-cv/translations/es')
        .set('Authorization', `Bearer ${KEY}`)
        .expect(204);

      expect(blogService.removeTranslation).toHaveBeenCalledTimes(1);
      expect(blogService.removeTranslation).toHaveBeenCalledWith(
        'tailor-a-cv',
        'es',
      );

      blogService.removeTranslation.mockRejectedValue(new NotFoundException());
      await request(server())
        .delete('/api/v1/blog/posts/tailor-a-cv/translations/fr')
        .set('Authorization', `Bearer ${KEY}`)
        .expect(404);
    });

    it('GET /blog/translations/missing needs the key and returns the service list', async () => {
      blogService.missingTranslations.mockResolvedValue([
        { slug: 'tailor-a-cv', missing: ['es', 'pt'] },
      ]);

      await request(server())
        .get('/api/v1/blog/translations/missing')
        .expect(401);
      const res = await request(server())
        .get('/api/v1/blog/translations/missing')
        .set('Authorization', `Bearer ${KEY}`)
        .expect(200);

      expect(res.body).toEqual([
        { slug: 'tailor-a-cv', missing: ['es', 'pt'] },
      ]);
    });
  });

  describe('rate limits', () => {
    // The throttler names of app.module; `short` allows 2 requests, so a
    // throttled route answers the third with 429.
    const STRICT = [
      { name: 'short', ttl: 60_000, limit: 2 },
      { name: 'medium', ttl: 60_000, limit: 1_000 },
      { name: 'long', ttl: 60_000, limit: 1_000 },
    ];

    beforeEach(async () => {
      await app.close();
      app = await createApp(blogService, () => publishKey, STRICT);
    });

    const SSR_KEY = 'ssr-key-0123456789abcdef0123456789abcdef';

    afterEach(() => {
      delete process.env.JOBS_SSR_SHARED_KEY;
    });

    /** Statuses of `times` GETs, with `x-curri-ssr-key: ssrKey` when given. */
    const statuses = async (path: string, times: number, ssrKey?: string) => {
      const result: number[] = [];
      for (let i = 0; i < times; i++) {
        const req = request(server()).get(path);
        if (ssrKey !== undefined) {
          req.set(JOBS_SSR_KEY_HEADER, ssrKey);
        }
        result.push((await req).status);
      }
      return result;
    };

    it('never throttles the image redirect', async () => {
      blogService.imageLocation.mockResolvedValue(
        'https://api.curri-ai.com/static/blog/a/id/cover.webp',
      );

      expect(await statuses('/api/v1/blog/images/a/cover.webp', 6)).toEqual(
        Array(6).fill(302),
      );
    });

    it('throttles the list and the post', async () => {
      blogService.get.mockResolvedValue({ slug: 'a' });

      expect(await statuses('/api/v1/blog/posts', 3)).toEqual([200, 200, 429]);
      expect(await statuses('/api/v1/blog/posts/a', 3)).toEqual([
        200, 200, 429,
      ]);
    });

    it('never throttles the list and the post for the SSR server (a valid key)', async () => {
      process.env.JOBS_SSR_SHARED_KEY = SSR_KEY;
      blogService.get.mockRejectedValue(new NotFoundException());

      expect(await statuses('/api/v1/blog/posts?page=7', 6, SSR_KEY)).toEqual(
        Array(6).fill(200),
      );
      expect(await statuses('/api/v1/blog/posts/missing', 6, SSR_KEY)).toEqual(
        Array(6).fill(404),
      );
    });

    it('throttles a wrong SSR key, and any key while none is set', async () => {
      process.env.JOBS_SSR_SHARED_KEY = SSR_KEY;
      blogService.get.mockResolvedValue({ slug: 'a' });

      expect(await statuses('/api/v1/blog/posts', 3, 'wrong-key')).toEqual([
        200, 200, 429,
      ]);

      delete process.env.JOBS_SSR_SHARED_KEY;
      expect(await statuses('/api/v1/blog/posts/a', 3, SSR_KEY)).toEqual([
        200, 200, 429,
      ]);
    });
  });
});
