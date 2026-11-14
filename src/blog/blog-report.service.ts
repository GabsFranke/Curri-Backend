import {
  BadGatewayException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { EmailService } from '../email/email.service';
import { LoggerService } from '../logger/logger.service';
import { reportToHtml } from './blog-report.util';
import type { BlogReportList, SentBlogReport } from './dto/blog.dto';

/**
 * Emails the blog agent's report on a post it published to
 * `BLOG_REPORT_EMAIL`, and keeps it with the post. The recipient comes from
 * the environment only, so the publish key cannot be used to send mail
 * anywhere else. Later runs read the kept reports (`list`) to see which
 * threads and sources earlier ones used.
 */
@Injectable()
export class BlogReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  async send(slug: string, markdown: string): Promise<SentBlogReport> {
    const recipient = this.configService.get<string>('BLOG_REPORT_EMAIL');
    if (!recipient) {
      this.logger.warn('BLOG_REPORT_EMAIL is not set: blog reports are off');
      throw new ServiceUnavailableException('Blog reports are not configured');
    }

    const post = await this.prisma.blogPost.findUnique({
      where: { slug_language: { slug, language: 'en' } },
      select: { title: true },
    });
    if (!post) {
      throw new NotFoundException(`Blog post ${slug} not found`);
    }

    // Kept before the email goes out, so a failed send still leaves it on
    // record; a report sent again replaces the earlier one.
    await this.prisma.blogPost.update({
      where: { slug_language: { slug, language: 'en' } },
      data: { report_markdown: markdown, reported_at: new Date() },
    });

    let previewUrl: string | undefined;
    try {
      ({ previewUrl } = await this.emailService.sendGenericEmail(
        recipient,
        `New blog post: ${post.title}`,
        markdown,
        reportToHtml(markdown),
      ));
    } catch (error) {
      // The transport's error stays in the log, out of the response.
      this.logger.error(
        `Blog report for ${slug} not sent: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new BadGatewayException('The report email could not be sent');
    }

    this.logger.log(`Sent the blog report for ${slug}`);
    return previewUrl ? { sent: true, previewUrl } : { sent: true };
  }

  /** The latest `limit` kept reports, newest first. */
  async list(limit: number): Promise<BlogReportList> {
    const posts = await this.prisma.blogPost.findMany({
      where: { language: 'en', report_markdown: { not: null } },
      orderBy: { reported_at: 'desc' },
      take: limit,
      select: {
        slug: true,
        title: true,
        published_at: true,
        reported_at: true,
        report_markdown: true,
      },
    });
    return {
      items: posts.map((post) => ({
        slug: post.slug,
        title: post.title,
        publishedAt: post.published_at.toISOString(),
        reportedAt: (post.reported_at ?? post.published_at).toISOString(),
        markdown: post.report_markdown ?? '',
      })),
    };
  }
}
