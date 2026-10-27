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
import type { SentBlogReport } from './dto/blog.dto';

/**
 * Emails the blog agent's report on a post it published to
 * `BLOG_REPORT_EMAIL`. The recipient comes from the environment only, so
 * the publish key cannot be used to send mail anywhere else.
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
      where: { slug },
      select: { title: true },
    });
    if (!post) {
      throw new NotFoundException(`Blog post ${slug} not found`);
    }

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
}
