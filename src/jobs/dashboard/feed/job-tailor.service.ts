import {
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { JobPosting } from '@prisma/client';
import { CvService } from '../../../cv/cv.service';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { jobNotFoundError, jobsHttpError } from '../../dto/jobs-http-errors';
import { sanitizeUntrustedText } from '../../shared/llm/untrusted-text.util';
import {
  normalizeRoleCategory,
  type RoleCategory,
} from '../../shared/types/job-requirements.types';
import { contentHashForUser } from '../core/custom-description.util';
import { TAILOR_LOCK_MS } from '../core/jobs-dashboard.constants';
import {
  TailorCvRequestDto,
  TailorCvResponseDto,
  TailoredJobDto,
} from './dto/feed.dto';

/** Longest job description written to a CV. */
export const TAILOR_DESCRIPTION_MAX_CHARS = 20000;

const TAILOR_CV_NAME_MAX_CHARS = 120;
const TAILOR_FIELD_MAX_CHARS = 500;
const TAILOR_URL_MAX_CHARS = 2048;

/** The posting columns a tailor writes to the CV. */
type TailorPosting = Pick<
  JobPosting,
  'title' | 'company' | 'description' | 'url'
>;

/**
 * `POST postings/:postingId/tailor` (contract 3.4 Tailor, D8): writes the
 * stored posting onto a new CV (`templateId`) or an existing one (`cvId`).
 *
 * Idempotent per user and posting: while the CV of an earlier tailor still
 * exists it is returned (`reused: true`) with no writes, unless `forceNew`.
 * A 2-minute claim on the state row (`tailor_started_at`) turns a concurrent
 * tailor of the same posting into 409 `TAILOR_IN_PROGRESS`. No
 * `CvApplication` is created: applying is a separate action.
 */
@Injectable()
export class JobTailorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cvService: CvService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Order: target check (400 `TAILOR_TARGET_INVALID`), state row (404
   * `JOB_NOT_FOUND`), reuse, template access (404 `TEMPLATE_NOT_FOUND`),
   * the posting's cached role ({@link cachedRoleCategory}), claim (409),
   * write, then `tailored_cv_id` is stored. The claim is
   * cleared whether the write succeeds or fails. CV service errors name
   * internal ids, so they are answered without their message (see
   * {@link tailorWriteError}): an unknown `cvId` is 404 `CV_NOT_FOUND`.
   */
  async tailor(
    userId: string,
    postingId: string,
    request: TailorCvRequestDto,
  ): Promise<TailorCvResponseDto> {
    if (!request.templateId === !request.cvId) {
      throw jobsHttpError(
        'TAILOR_TARGET_INVALID',
        HttpStatus.BAD_REQUEST,
        'Choose either a template or one of your CVs.',
      );
    }

    const row = await this.prisma.userJobState.findUnique({
      where: {
        auth0_user_id_posting_id: {
          auth0_user_id: userId,
          posting_id: postingId,
        },
      },
      select: {
        tailored_cv_id: true,
        custom_description: true,
        posting: {
          select: {
            title: true,
            company: true,
            description: true,
            url: true,
            content_hash: true,
            // A pasted posting's content hash holds its external id
            source: true,
            external_id: true,
          },
        },
      },
    });
    if (!row) {
      throw jobNotFoundError();
    }
    const job = toTailoredJob(row.posting, row.custom_description);

    if (!request.forceNew && row.tailored_cv_id) {
      const existing = await this.prisma.cvMetadata.findFirst({
        where: { id: row.tailored_cv_id, auth0_user_id: userId },
        select: { id: true, cv_name: true },
      });
      if (existing) {
        return {
          cvId: existing.id,
          cvName: existing.cv_name ?? '',
          created: false,
          reused: true,
          job,
        };
      }
    }

    if (request.templateId) {
      await this.assertTemplateUsable(userId, request.templateId);
    }
    const roleCategory = await this.cachedRoleCategory(
      row.posting,
      row.custom_description,
    );

    const claimedAt = await this.claim(userId, postingId);
    try {
      const response = request.templateId
        ? await this.createFromTemplate(
            userId,
            request.templateId,
            request,
            job,
            roleCategory,
          )
        : await this.writeOntoCv(
            userId,
            request.cvId as string,
            job,
            roleCategory,
          );
      await this.prisma.userJobState.updateMany({
        where: { auth0_user_id: userId, posting_id: postingId },
        data: { tailored_cv_id: response.cvId },
      });
      return response;
    } finally {
      await this.releaseClaim(userId, postingId, claimedAt);
    }
  }

  private async createFromTemplate(
    userId: string,
    templateId: string,
    request: TailorCvRequestDto,
    job: TailoredJobDto,
    roleCategory: RoleCategory | null,
  ): Promise<TailorCvResponseDto> {
    const cvName = request.cvName ?? defaultCvName(job);
    const created = await this.cvService.createCvDraft(
      userId,
      templateId,
      cvName,
      job.jobDescription,
      job.jobTitle,
      job.companyName,
      job.jobPostUrl || undefined,
      undefined, // initial_content
      undefined, // chat_session_id
      undefined, // sections_to_include
      undefined, // section_metadata
      roleCategory,
    );
    if (!created.success) {
      throw tailorWriteError(created.error, templateNotFound);
    }
    return {
      cvId: created.data.id,
      cvName: created.data.cv_name ?? cvName,
      created: true,
      reused: false,
      job,
    };
  }

  private async writeOntoCv(
    userId: string,
    cvId: string,
    job: TailoredJobDto,
    roleCategory: RoleCategory | null,
  ): Promise<TailorCvResponseDto> {
    const updated = await this.cvService.patchCvMetadata(userId, cvId, {
      job_title: job.jobTitle,
      company_name: job.companyName,
      job_description: job.jobDescription,
      job_post_url: job.jobPostUrl,
      role_category: roleCategory,
    });
    if (!updated.success) {
      throw tailorWriteError(updated.error, cvNotFound);
    }
    return {
      cvId: updated.data.id,
      cvName: updated.data.cv_name ?? '',
      created: false,
      reused: false,
      job,
    };
  }

  /**
   * The role category the CV gets: the posting's cached requirements
   * extraction under the key it is scored by ({@link contentHashForUser}:
   * the description the user pasted, else the posting's), through
   * {@link normalizeRoleCategory} (older rows hold free text). Null when
   * there is no extraction or it names no role. No extraction is made here.
   * The role is optional, so a failed lookup is logged and read as none
   * rather than failing the tailor.
   */
  private async cachedRoleCategory(
    posting: Pick<
      JobPosting,
      'title' | 'company' | 'content_hash' | 'source' | 'external_id'
    >,
    customDescription: string | null,
  ): Promise<RoleCategory | null> {
    try {
      const cached = await this.prisma.jobRequirementsCache.findUnique({
        where: { job_hash: contentHashForUser(posting, customDescription) },
        select: { role_category: true },
      });
      return normalizeRoleCategory(cached?.role_category) || null;
    } catch (error) {
      this.logger.warn(
        `Tailor role lookup failed, writing no role: ${String(error)}`,
      );
      return null;
    }
  }

  /**
   * Sets `tailor_started_at` unless another tailor holds it (set less than
   * {@link TAILOR_LOCK_MS} ago). A single conditional UPDATE, so of
   * concurrent callers exactly one wins.
   *
   * @returns the claim time, which {@link releaseClaim} matches on
   */
  private async claim(userId: string, postingId: string): Promise<Date> {
    const now = new Date();
    const { count } = await this.prisma.userJobState.updateMany({
      where: {
        auth0_user_id: userId,
        posting_id: postingId,
        OR: [
          { tailor_started_at: null },
          {
            tailor_started_at: {
              lt: new Date(now.getTime() - TAILOR_LOCK_MS),
            },
          },
        ],
      },
      data: { tailor_started_at: now },
    });
    if (count === 0) {
      throw jobsHttpError(
        'TAILOR_IN_PROGRESS',
        HttpStatus.CONFLICT,
        'A CV is already being tailored for this job',
      );
    }
    return now;
  }

  /**
   * Clears this call's claim, but not a newer one taken after it expired. A
   * failure is logged rather than thrown, so it never hides the outcome; the
   * claim then expires on its own.
   */
  private async releaseClaim(
    userId: string,
    postingId: string,
    claimedAt: Date,
  ): Promise<void> {
    try {
      await this.prisma.userJobState.updateMany({
        where: {
          auth0_user_id: userId,
          posting_id: postingId,
          tailor_started_at: claimedAt,
        },
        data: { tailor_started_at: null },
      });
    } catch (error) {
      this.logger.warn(
        `Tailor claim on posting ${postingId} not released: ${String(error)}`,
      );
    }
  }

  /**
   * 404 `TEMPLATE_NOT_FOUND` unless the template exists and is public or
   * owned by the user. `CvService.createCvDraft` only checks existence.
   */
  private async assertTemplateUsable(
    userId: string,
    templateId: string,
  ): Promise<void> {
    const template = await this.prisma.template.findFirst({
      where: {
        id: templateId,
        OR: [{ is_public: true }, { auth0_user_id: userId }],
      },
      select: { id: true },
    });
    if (!template) {
      throw templateNotFound();
    }
  }
}

/** The 404 `TEMPLATE_NOT_FOUND` error. */
function templateNotFound(): HttpException {
  return jobsHttpError(
    'TEMPLATE_NOT_FOUND',
    HttpStatus.NOT_FOUND,
    'Template not found',
  );
}

/** The 404 `CV_NOT_FOUND` error: the CV to write onto is not the user's. */
function cvNotFound(): HttpException {
  return jobsHttpError('CV_NOT_FOUND', HttpStatus.NOT_FOUND, 'CV not found');
}

/**
 * A failed CV service write as the tailor answers it. Its messages name
 * internal ids (the CV or template id), so a 404 becomes `notFound()` and a
 * 500 a message without them (the CV service logs its cause); any other
 * error passes through unchanged.
 */
function tailorWriteError(
  error: HttpException,
  notFound: () => HttpException,
): HttpException {
  if (error instanceof NotFoundException) {
    return notFound();
  }
  if (error instanceof InternalServerErrorException) {
    return new InternalServerErrorException(
      'Could not write the job onto the CV. Please try again.',
    );
  }
  return error;
}

/**
 * The job fields written to the CV, from the stored posting: one-line title,
 * company and URL, and the full description (the one the user pasted,
 * when there is one) sanitized and capped at
 * {@link TAILOR_DESCRIPTION_MAX_CHARS}.
 */
function toTailoredJob(
  posting: TailorPosting,
  customDescription: string | null,
): TailoredJobDto {
  return {
    jobTitle: cleanLine(posting.title),
    companyName: cleanLine(posting.company),
    jobDescription: sanitizeUntrustedText(
      customDescription ?? posting.description,
      TAILOR_DESCRIPTION_MAX_CHARS,
    ),
    jobPostUrl: cleanLine(posting.url, TAILOR_URL_MAX_CHARS),
  };
}

/**
 * One line of untrusted text: control chars stripped, whitespace collapsed.
 * The posting title and company as a tailor writes them onto the CV.
 */
export function cleanLine(
  text: unknown,
  maxLength = TAILOR_FIELD_MAX_CHARS,
): string {
  return sanitizeUntrustedText(text, maxLength).replace(/\s+/g, ' ').trim();
}

/** `<title> at <company>`, at most 120 chars. */
function defaultCvName(job: { jobTitle: string; companyName: string }): string {
  const name =
    [job.jobTitle, job.companyName].filter(Boolean).join(' at ') ||
    'Tailored CV';
  return name.slice(0, TAILOR_CV_NAME_MAX_CHARS).trim();
}
