import {
  BadGatewayException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import type { EmailService } from '../email/email.service';
import type { LoggerService } from '../logger/logger.service';
import { BlogReportService } from './blog-report.service';

const REPORT =
  '# Published\n\nRead it at https://curri-ai.com/blog/tailor-a-cv.\n\nNotes: <none>';

describe('BlogReportService', () => {
  let recipient: string | undefined;
  let prisma: {
    blogPost: { findUnique: jest.Mock; update: jest.Mock; findMany: jest.Mock };
  };
  let email: { sendGenericEmail: jest.Mock };
  let logger: { log: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let service: BlogReportService;

  beforeEach(() => {
    recipient = 'owner@example.com';
    prisma = {
      blogPost: {
        findUnique: jest.fn().mockResolvedValue({ title: 'Tailor a CV' }),
        update: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    email = { sendGenericEmail: jest.fn().mockResolvedValue({}) };
    logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const config = {
      get: jest.fn((name: string) =>
        name === 'BLOG_REPORT_EMAIL' ? recipient : undefined,
      ),
    };
    service = new BlogReportService(
      prisma as unknown as PrismaService,
      email as unknown as EmailService,
      config as unknown as ConfigService,
      logger as unknown as LoggerService,
    );
  });

  it('emails the report to BLOG_REPORT_EMAIL, as text and escaped HTML with links', async () => {
    await expect(service.send('tailor-a-cv', REPORT)).resolves.toEqual({
      sent: true,
    });

    expect(prisma.blogPost.findUnique).toHaveBeenCalledWith({
      where: { slug_language: { slug: 'tailor-a-cv', language: 'en' } },
      select: { title: true },
    });
    expect(prisma.blogPost.update).toHaveBeenCalledWith({
      where: { slug_language: { slug: 'tailor-a-cv', language: 'en' } },
      data: { report_markdown: REPORT, reported_at: expect.any(Date) as Date },
    });
    expect(email.sendGenericEmail).toHaveBeenCalledTimes(1);
    const [to, subject, text, html] = email.sendGenericEmail.mock
      .calls[0] as string[];
    expect(to).toBe('owner@example.com');
    expect(subject).toBe('New blog post: Tailor a CV');
    expect(text).toBe(REPORT);
    expect(html).toContain(
      '<a href="https://curri-ai.com/blog/tailor-a-cv">https://curri-ai.com/blog/tailor-a-cv</a>.',
    );
    expect(html).toContain('Notes: &lt;none&gt;');
  });

  it("returns the test account's preview URL when there is one", async () => {
    email.sendGenericEmail.mockResolvedValue({
      previewUrl: 'https://ethereal.email/message/abc',
    });

    await expect(service.send('tailor-a-cv', REPORT)).resolves.toEqual({
      sent: true,
      previewUrl: 'https://ethereal.email/message/abc',
    });
  });

  it('answers 503 while BLOG_REPORT_EMAIL is unset, before reading the post', async () => {
    for (const unset of [undefined, '']) {
      recipient = unset;
      await expect(service.send('tailor-a-cv', REPORT)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    }
    expect(prisma.blogPost.findUnique).not.toHaveBeenCalled();
    expect(prisma.blogPost.update).not.toHaveBeenCalled();
    expect(email.sendGenericEmail).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('BLOG_REPORT_EMAIL is not set'),
    );
  });

  it('answers 404 for an unknown post, sending nothing', async () => {
    prisma.blogPost.findUnique.mockResolvedValue(null);

    await expect(service.send('missing', REPORT)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.blogPost.update).not.toHaveBeenCalled();
    expect(email.sendGenericEmail).not.toHaveBeenCalled();
  });

  it('answers 502 when sending fails, with the report kept, logging the error but not returning it', async () => {
    email.sendGenericEmail.mockRejectedValue(
      new Error('Invalid login: 535 smtp.example.com credentials rejected'),
    );

    const error = (await service
      .send('tailor-a-cv', REPORT)
      .catch((e: unknown) => e)) as BadGatewayException;

    expect(error).toBeInstanceOf(BadGatewayException);
    expect(prisma.blogPost.update).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(error.getResponse())).not.toContain('smtp');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('535 smtp.example.com'),
    );
  });

  it('lists the kept reports, newest first, with their posts', async () => {
    prisma.blogPost.findMany.mockResolvedValue([
      {
        slug: 'tailor-a-cv',
        title: 'Tailor a CV',
        published_at: new Date('2026-10-20T10:00:00.000Z'),
        reported_at: new Date('2026-10-20T10:05:00.000Z'),
        report_markdown: REPORT,
      },
    ]);

    await expect(service.list(20)).resolves.toEqual({
      items: [
        {
          slug: 'tailor-a-cv',
          title: 'Tailor a CV',
          publishedAt: '2026-10-20T10:00:00.000Z',
          reportedAt: '2026-10-20T10:05:00.000Z',
          markdown: REPORT,
        },
      ],
    });
    expect(prisma.blogPost.findMany).toHaveBeenCalledWith({
      where: { language: 'en', report_markdown: { not: null } },
      orderBy: { reported_at: 'desc' },
      take: 20,
      select: {
        slug: true,
        title: true,
        published_at: true,
        reported_at: true,
        report_markdown: true,
      },
    });
  });
});
