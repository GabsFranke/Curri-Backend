import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export const AGENT_REPORT_SUBJECT_MAX_LENGTH = 200;
export const AGENT_REPORT_MARKDOWN_MAX_LENGTH = 100_000;
export const AGENT_REPORT_MAX_IMAGES = 8;
export const AGENT_REPORT_MAX_IMAGE_BYTES = 3 * 1024 * 1024;
/** Requests per client per hour, on the app's `long` throttler. */
export const AGENT_REPORT_RATE_LIMIT = 30;
export const AGENT_REPORT_RATE_TTL_MS = 60 * 60 * 1000;

/**
 * The text fields of `POST /agent-reports` (the images are file parts).
 * There is no recipient: the mail goes to `BLOG_REPORT_EMAIL`, and the
 * global pipe refuses any field not listed here.
 */
export class AgentReportDto {
  /** Line breaks become spaces, so a subject can never add a mail header. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.replace(/[\r\n\u2028\u2029]+/g, ' ').trim()
      : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(AGENT_REPORT_SUBJECT_MAX_LENGTH)
  subject: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(AGENT_REPORT_MARKDOWN_MAX_LENGTH)
  markdown: string;
}

export interface SentAgentReport {
  sent: true;
  /** The message on Ethereal, when the email service uses its test account (local development). */
  previewUrl?: string;
}
