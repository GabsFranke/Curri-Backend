import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import sharp from 'sharp';
import request from 'supertest';
import { JwksService } from '../auth/jwks.service';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { CustomThrottlerGuard } from '../common/guards/throttle.guard';
import { ResultInterceptor } from '../common/interceptors/result.interceptor';
import { EmailService } from '../email/email.service';
import { LoggerService } from '../logger/logger.service';
import { AgentReportKeyGuard } from './agent-report-key.guard';
import { AgentReportsController } from './agent-reports.controller';
import { AgentReportsService } from './agent-reports.service';

const KEY = 'test-agent-key-0123456789abcdef0123456789abcdef';
const BLOG_KEY = 'test-blog-key-0123456789abcdef0123456789abcdef';
const OWNER = 'owner@example.com';

type Settings = {
  AGENT_REPORT_API_KEY?: string;
  BLOG_PUBLISH_API_KEY?: string;
  BLOG_REPORT_EMAIL?: string;
};

/** A real PNG of the given size, as the agent's screenshots are. */
function png(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 200, g: 40, b: 40 },
    },
  })
    .png()
    .toBuffer();
}

/**
 * Same pipeline as `main.ts` (filter, interceptor, pipe options, prefix) plus
 * the global throttler guard, over the real service: only the mail transport
 * is replaced.
 */
async function createApp(
  settings: () => Settings,
  sendGenericEmail: jest.Mock,
  throttlers: Parameters<typeof ThrottlerModule.forRoot>[0] = [
    { name: 'short', ttl: 1000, limit: 1_000 },
    { name: 'medium', ttl: 10_000, limit: 1_000 },
    { name: 'long', ttl: 60_000, limit: 200 },
  ],
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot(throttlers)],
    controllers: [AgentReportsController],
    providers: [
      { provide: APP_GUARD, useClass: CustomThrottlerGuard },
      // What the guard gets from the global AuthModule in the app
      { provide: JwksService, useValue: { isKnownKey: () => false } },
      {
        provide: ConfigService,
        useValue: {
          get: (name: string) => settings()[name as keyof Settings],
        },
      },
      { provide: EmailService, useValue: { sendGenericEmail } },
      {
        provide: LoggerService,
        useValue: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
      },
      AgentReportsService,
      AgentReportKeyGuard,
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost)));
  app.useGlobalInterceptors(new ResultInterceptor());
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

describe('AgentReportsController (HTTP)', () => {
  let app: INestApplication;
  let settings: Settings;
  let sendGenericEmail: jest.Mock;

  beforeEach(async () => {
    settings = {
      AGENT_REPORT_API_KEY: KEY,
      BLOG_PUBLISH_API_KEY: BLOG_KEY,
      BLOG_REPORT_EMAIL: OWNER,
    };
    sendGenericEmail = jest.fn().mockResolvedValue({});
    app = await createApp(() => settings, sendGenericEmail);
  });

  afterEach(async () => {
    await app.close();
  });

  const server = () => app.getHttpServer();

  /** The request without its images; callers attach them. */
  const post = (
    fields: Record<string, string> = { subject: 'Daily', markdown: '# Hi' },
    auth: string | null = `Bearer ${KEY}`,
  ) => {
    const req = request(server()).post('/api/v1/agent-reports');
    if (auth) req.set('Authorization', auth);
    for (const [name, value] of Object.entries(fields)) {
      req.field(name, value);
    }
    return req;
  };

  /** The one email sent: [to, subject, text, html, attachments]. */
  const sent = () => {
    expect(sendGenericEmail).toHaveBeenCalledTimes(1);
    return sendGenericEmail.mock.calls[0] as [
      string,
      string,
      string,
      string,
      {
        filename: string;
        content: Buffer;
        contentType: string;
        contentDisposition: string;
        cid: string;
      }[],
    ];
  };

  describe('the key', () => {
    it('answers 401 without a key, with a wrong key, and with the blog key', async () => {
      await post(undefined, null).expect(401);
      await post(undefined, 'Bearer wrong-key').expect(401);
      await post(undefined, `Bearer ${BLOG_KEY}`).expect(401);

      expect(sendGenericEmail).not.toHaveBeenCalled();
    });

    it('answers 401 for every request while the key is unset', async () => {
      settings.AGENT_REPORT_API_KEY = undefined;

      await post().expect(401);
      await post(undefined, `Bearer ${BLOG_KEY}`).expect(401);
      await post(undefined, 'Bearer ').expect(401);

      expect(sendGenericEmail).not.toHaveBeenCalled();
    });
  });

  describe('the recipient', () => {
    it('is BLOG_REPORT_EMAIL, whatever the request says', async () => {
      await post({
        subject: 'Daily',
        markdown: '# Hi',
        to: 'evil@example.com',
        recipient: 'evil@example.com',
        email: 'evil@example.com',
      }).expect(400);
      expect(sendGenericEmail).not.toHaveBeenCalled();

      // Nor in the query string or a header: the owner still gets it
      await request(server())
        .post(
          '/api/v1/agent-reports?to=evil@example.com&email=evil@example.com',
        )
        .set('Authorization', `Bearer ${KEY}`)
        .set('Cc', 'evil@example.com')
        .field('subject', 'Daily')
        .field('markdown', '# Hi')
        .expect(202);
      expect(sent()[0]).toBe(OWNER);
    });

    it('answers 503 and sends nothing when BLOG_REPORT_EMAIL is unset', async () => {
      settings.BLOG_REPORT_EMAIL = undefined;

      await post().expect(503);
      expect(sendGenericEmail).not.toHaveBeenCalled();
    });
  });

  describe('the mail', () => {
    it('sends the markdown as text, with the subject prefixed, to the owner: 202 { sent: true }', async () => {
      const res = await post({
        subject: '  Daily check  ',
        markdown: '# Report\n\nAll **good**.',
      }).expect(202);

      expect(res.body).toEqual({ sent: true });
      const [to, subject, text, html, attachments] = sent();
      expect(to).toBe(OWNER);
      expect(subject).toBe('Curri agent: Daily check');
      expect(text).toBe('# Report\n\nAll **good**.');
      expect(html).toContain('<h1>Report</h1>');
      expect(html).toContain('<strong>good</strong>');
      expect(attachments).toEqual([]);
    });

    it('returns the preview URL of a message sent through the test account', async () => {
      sendGenericEmail.mockResolvedValue({
        previewUrl: 'https://ethereal.email/message/abc',
      });

      const res = await post().expect(202);

      expect(res.body).toEqual({
        sent: true,
        previewUrl: 'https://ethereal.email/message/abc',
      });
    });

    it('answers 502 with a generic message when the send fails', async () => {
      sendGenericEmail.mockRejectedValue(new Error('smtp password wrong'));

      const res = await post().expect(502);

      expect(JSON.stringify(res.body)).toContain(
        'The report email could not be sent',
      );
      expect(JSON.stringify(res.body)).not.toContain('smtp password');
    });

    it('turns line breaks in the subject into spaces, so no header can be added', async () => {
      await post({
        subject: 'Daily\r\nBcc: evil@example.com\nX-Evil: 1',
        markdown: '# Hi',
      }).expect(202);

      const [, subject] = sent();
      expect(subject).toBe(
        'Curri agent: Daily Bcc: evil@example.com X-Evil: 1',
      );
      expect(subject).not.toMatch(/[\r\n]/);
    });

    it('escapes markup in the report in the HTML', async () => {
      await post({
        subject: 'Daily',
        markdown:
          'Before <script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1))',
      }).expect(202);

      const [, , text, html] = sent();
      expect(text).toContain('<script>alert(1)</script>');
      expect(html).not.toContain('<script');
      expect(html).not.toContain('<img');
      expect(html).not.toContain('href="javascript');
      expect(html).toContain('&lt;script&gt;');
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    });
  });

  describe('the fields', () => {
    it('answers 400 for a missing, blank or too long subject', async () => {
      await post({ markdown: '# Hi' }).expect(400);
      await post({ subject: '   ', markdown: '# Hi' }).expect(400);
      await post({ subject: '\r\n', markdown: '# Hi' }).expect(400);
      await post({ subject: 'x'.repeat(201), markdown: '# Hi' }).expect(400);
      expect(sendGenericEmail).not.toHaveBeenCalled();

      await post({ subject: 'x'.repeat(200), markdown: '# Hi' }).expect(202);
      expect(sendGenericEmail).toHaveBeenCalledTimes(1);
    });

    it('answers 400 for a missing, empty or too long markdown', async () => {
      await post({ subject: 'Daily' }).expect(400);
      await post({ subject: 'Daily', markdown: '' }).expect(400);
      await post({ subject: 'Daily', markdown: 'x'.repeat(100_001) }).expect(
        400,
      );
      expect(sendGenericEmail).not.toHaveBeenCalled();

      await post({ subject: 'Daily', markdown: 'x'.repeat(100_000) }).expect(
        202,
      );
    });
  });

  describe('the images', () => {
    it('re-encodes an image as a JPEG of at most 1000 px, and shows it first in the HTML by its cid', async () => {
      const wide = await png(1600, 800);
      const small = await png(60, 40);

      await post({ subject: 'Daily', markdown: '# Hi' })
        .attach('images', wide, {
          filename: 'a.png',
          contentType: 'image/png',
        })
        .attach('images', small, {
          filename: 'b.png',
          contentType: 'image/png',
        })
        .expect(202);

      const [, , , html, attachments] = sent();
      expect(attachments).toHaveLength(2);
      const metas = await Promise.all(
        attachments.map((a) => sharp(a.content).metadata()),
      );
      expect(metas.map((m) => m.format)).toEqual(['jpeg', 'jpeg']);
      // Reduced to 1000 px wide, and the small one not enlarged
      expect(metas.map((m) => [m.width, m.height])).toEqual([
        [1000, 500],
        [60, 40],
      ]);
      for (const [i, attachment] of attachments.entries()) {
        expect(attachment).toMatchObject({
          filename: `page-${i + 1}.jpg`,
          contentType: 'image/jpeg',
          contentDisposition: 'inline',
        });
        expect(html).toContain(
          `<img src="cid:${attachment.cid}" alt="Page ${i + 1}" style="display:block;max-width:100%;margin:0 0 16px;border:1px solid #d0d7de">`,
        );
      }
      expect(new Set(attachments.map((a) => a.cid)).size).toBe(2);
      // The images come first, then the report
      expect(html.indexOf('cid:')).toBeLessThan(html.indexOf('<h1>Hi</h1>'));
    });

    it('reads the format from the bytes: JPEG and WebP are taken too', async () => {
      const jpeg = await sharp(await png(30, 30))
        .jpeg()
        .toBuffer();
      const webp = await sharp(await png(30, 30))
        .webp()
        .toBuffer();

      await post()
        .attach('images', jpeg, { filename: 'a.jpg' })
        .attach('images', webp, { filename: 'b.webp' })
        .expect(202);

      expect(sent()[4]).toHaveLength(2);
    });

    it('answers 400 and sends nothing for a file that is not an image, even named .png', async () => {
      const good = await png(30, 30);

      await post()
        .attach('images', good, { filename: 'a.png', contentType: 'image/png' })
        .attach(
          'images',
          Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
          {
            filename: 'b.png',
            contentType: 'image/png',
          },
        )
        .expect(400);
      await post()
        .attach('images', Buffer.from('not an image at all'), {
          filename: 'c.png',
          contentType: 'image/png',
        })
        .expect(400);
      await post()
        .attach('images', Buffer.from('%PDF-1.4'), {
          filename: 'd.pdf',
          contentType: 'application/pdf',
        })
        .expect(400);

      expect(sendGenericEmail).not.toHaveBeenCalled();
    });

    it('accepts 8 images and refuses 9', async () => {
      const image = await png(20, 20);
      const withImages = (count: number) => {
        const req = post();
        for (let i = 0; i < count; i++) {
          req.attach('images', image, {
            filename: `p${i}.png`,
            contentType: 'image/png',
          });
        }
        return req;
      };

      await withImages(9).expect(400);
      expect(sendGenericEmail).not.toHaveBeenCalled();

      await withImages(8).expect(202);
      expect(sent()[4]).toHaveLength(8);
    });

    it('answers 400 for an image over the 4,000,000 pixel limit, and sends nothing', async () => {
      // A page image is 794 by 1123 px, under 900,000 pixels
      const huge = await png(2001, 2000);
      await post()
        .attach('images', huge, {
          filename: 'huge.png',
          contentType: 'image/png',
        })
        .expect(400);

      expect(sendGenericEmail).not.toHaveBeenCalled();
    });

    it('answers 413 for an image over 3 MiB, and sends nothing', async () => {
      await post()
        .attach('images', Buffer.alloc(3 * 1024 * 1024 + 1), {
          filename: 'big.png',
          contentType: 'image/png',
        })
        .expect(413);

      expect(sendGenericEmail).not.toHaveBeenCalled();
    });
  });
});

describe('AgentReportsController rate limit', () => {
  it('allows 30 requests an hour per client, then answers 429', async () => {
    const sendGenericEmail = jest.fn().mockResolvedValue({});
    // The throttler names of app.module, the short and medium ones wide open
    const app = await createApp(
      () => ({ AGENT_REPORT_API_KEY: KEY, BLOG_REPORT_EMAIL: OWNER }),
      sendGenericEmail,
      [
        { name: 'short', ttl: 1000, limit: 1_000 },
        { name: 'medium', ttl: 10_000, limit: 1_000 },
        { name: 'long', ttl: 60_000, limit: 200 },
      ],
    );
    try {
      const send = () =>
        request(app.getHttpServer())
          .post('/api/v1/agent-reports')
          .set('Authorization', `Bearer ${KEY}`)
          .field('subject', 'Daily')
          .field('markdown', '# Hi');

      for (let i = 0; i < 30; i++) {
        await send().expect(202);
      }
      await send().expect(429);
      expect(sendGenericEmail).toHaveBeenCalledTimes(30);
    } finally {
      await app.close();
    }
  }, 30_000);
});
