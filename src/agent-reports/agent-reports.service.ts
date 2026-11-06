import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import { reportToHtml } from '../blog/blog-report.util';
import { oneAtATime } from '../cv/user-photo.service';
import { EmailService } from '../email/email.service';
import { LoggerService } from '../logger/logger.service';
import type { SentAgentReport } from './dto/agent-report.dto';

const NOT_AN_IMAGE = 'Each image must be a JPEG, PNG or WebP image';
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp']);
const MAX_INPUT_PIXELS = 4_000_000;
const MAX_WIDTH = 1000;
const QUALITY = 82;
const IMAGE_STYLE =
  'display:block;max-width:100%;margin:0 0 16px;border:1px solid #d0d7de';

/**
 * Emails a scheduled agent's report, with its page images, to
 * `BLOG_REPORT_EMAIL`. The recipient comes from the environment only, so the
 * agent's key cannot be used to send mail anywhere else.
 */
@Injectable()
export class AgentReportsService {
  constructor(
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  async send(
    subject: string,
    markdown: string,
    images: Express.Multer.File[],
  ): Promise<SentAgentReport> {
    const recipient = this.configService.get<string>('BLOG_REPORT_EMAIL');
    if (!recipient) {
      this.logger.warn(
        'BLOG_REPORT_EMAIL is not set: agent reports are refused',
      );
      throw new ServiceUnavailableException('Agent reports are not configured');
    }

    // All images are checked before any mail goes out
    const jpegs: Buffer[] = [];
    for (const image of images) {
      jpegs.push(await toJpeg(image.buffer));
    }

    const cids = jpegs.map((_, i) => `agent-report-page-${i + 1}@curri`);
    const tags = cids.map(
      (cid, i) =>
        `<img src="cid:${cid}" alt="Page ${i + 1}" style="${IMAGE_STYLE}">`,
    );
    const attachments = jpegs.map((content, i) => ({
      filename: `page-${i + 1}.jpg`,
      content,
      contentType: 'image/jpeg',
      contentDisposition: 'inline' as const,
      cid: cids[i],
    }));

    let previewUrl: string | undefined;
    try {
      ({ previewUrl } = await this.emailService.sendGenericEmail(
        recipient,
        `Curri agent: ${subject}`,
        markdown,
        tags.join('\n') + reportToHtml(markdown),
        attachments,
      ));
    } catch (error) {
      // The transport's error stays in the log, out of the response.
      this.logger.error(
        `Agent report not sent: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new BadGatewayException('The report email could not be sent');
    }

    this.logger.log(
      `Sent an agent report: subject of ${subject.length} characters, ${jpegs.length} images`,
    );
    return previewUrl ? { sent: true, previewUrl } : { sent: true };
  }
}

/**
 * A JPEG of at most 1000 px wide (never enlarged), orientation applied,
 * transparency on white, metadata dropped. The real format is read from the
 * bytes, whatever the client claimed.
 */
function toJpeg(input: Buffer): Promise<Buffer> {
  return oneAtATime(async () => {
    try {
      const format = (
        await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()
      ).format;
      if (!format || !ACCEPTED_FORMATS.has(format)) {
        throw new BadRequestException(NOT_AN_IMAGE);
      }
      return await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
        .rotate()
        .resize({ width: MAX_WIDTH, withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: QUALITY })
        .toBuffer();
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(NOT_AN_IMAGE);
    }
  });
}
