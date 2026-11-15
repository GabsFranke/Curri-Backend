import { randomUUID } from 'crypto';
import {
  BadRequestException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  CvApplication,
  CvApplicationStage,
  CvApplicationStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { nextApplicationStage } from './cv-application-stage.util';
import {
  ApplicationDetail,
  ApplicationWithCv,
  BulkApplicationActionDto,
  BulkApplicationActionResultDto,
  CreateApplicationDto,
  JOBS_FOR_YOU_SOURCE,
  SAVED_JOBS_MAX,
  SavedJob,
  UpdateApplicationDto,
} from './dto/applications.dto';
import { MATCH_TIERS } from '../jobs/dto/job-search-filters.dto';
import { MANUAL_POSTING_SOURCE } from '../jobs/shared/postings/posting.constants';

/** The part of the CV an application names that the API returns. */
const CV_SELECT = { select: { id: true, cv_name: true } } as const;

/** `company_name` of an application made from a posting with no company. */
const UNKNOWN_COMPANY = 'Unknown company';

/** What {@link ApplicationsService} reads of an application it locks. */
type LockedApplication = Pick<
  CvApplication,
  'status' | 'stage' | 'cv_metadata_id' | 'posting_id'
>;

/** Prisma's unique constraint violation. */
const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

/** A row read with `include: { cv_metadata: CV_SELECT }`, as the API returns it. */
const withCv = ({
  cv_metadata,
  ...application
}: CvApplication & {
  cv_metadata: ApplicationWithCv['cv'];
}): ApplicationWithCv => ({ ...application, cv: cv_metadata });

/**
 * The caller's job applications (`/applications`, and the deprecated
 * `/cvs/:cvId/applications`). An application belongs to its user and may
 * name the CV it was sent with; that CV's `application_count` counts it.
 * Every status change writes an event and the new `stage`
 * ({@link nextApplicationStage}) in the transaction of the change. The
 * optional `cvId` of the per-CV routes limits a call to that CV's
 * applications: another one is 404.
 */
@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /** Newest application date first. Not paginated. */
  async listApplications(
    auth0UserId: string,
    cvId?: string,
  ): Promise<ApplicationWithCv[]> {
    this.logger.log(
      `Listing applications for user ${auth0UserId}${cvId ? ` and CV ${cvId}` : ''}`,
    );

    try {
      if (cvId !== undefined) {
        await this.verifyCvOwnership(auth0UserId, cvId);
      }

      const applications = await this.prisma.cvApplication.findMany({
        where: { auth0_user_id: auth0UserId, cv_metadata_id: cvId },
        orderBy: [{ application_date: 'desc' }, { created_at: 'desc' }],
        include: { cv_metadata: CV_SELECT },
      });

      this.logger.log(
        `Found ${applications.length} applications for user ${auth0UserId}`,
      );
      return applications.map(withCv);
    } catch (error) {
      return this.unexpected(
        error,
        'listing applications',
        `user ${auth0UserId}`,
      );
    }
  }

  /**
   * The jobs the caller saved in Jobs For You and has not applied to yet:
   * saved, not marked applied, not hidden, and with no application of the
   * caller. Newest saved first, at most {@link SAVED_JOBS_MAX}.
   */
  async listSavedJobs(auth0UserId: string): Promise<SavedJob[]> {
    this.logger.log(`Listing saved jobs for user ${auth0UserId}`);

    try {
      const states = await this.prisma.userJobState.findMany({
        where: {
          auth0_user_id: auth0UserId,
          saved_at: { not: null },
          applied_at: null,
          hidden_at: null,
          posting: { applications: { none: { auth0_user_id: auth0UserId } } },
        },
        orderBy: [{ saved_at: 'desc' }, { id: 'asc' }],
        take: SAVED_JOBS_MAX,
        select: {
          posting_id: true,
          saved_at: true,
          match_tier: true,
          match_overall: true,
          tailored_cv_id: true,
          posting: {
            select: {
              title: true,
              company: true,
              location: true,
              is_remote: true,
              url: true,
            },
          },
        },
      });

      // A tailored CV the user deleted since is not named.
      const tailoredIds = states.flatMap((state) =>
        state.tailored_cv_id ? [state.tailored_cv_id] : [],
      );
      const ownCvs = new Set(
        tailoredIds.length === 0
          ? []
          : (
              await this.prisma.cvMetadata.findMany({
                where: { id: { in: tailoredIds }, auth0_user_id: auth0UserId },
                select: { id: true },
              })
            ).map((cv) => cv.id),
      );

      return states.map(({ posting, ...state }) => ({
        posting_id: state.posting_id,
        ...posting,
        saved_at: state.saved_at as Date,
        match_tier:
          MATCH_TIERS.find((tier) => tier === state.match_tier) ?? null,
        match_overall: state.match_overall,
        tailored_cv_id:
          state.tailored_cv_id && ownCvs.has(state.tailored_cv_id)
            ? state.tailored_cv_id
            : null,
      }));
    } catch (error) {
      return this.unexpected(
        error,
        'listing saved jobs',
        `user ${auth0UserId}`,
      );
    }
  }

  /** The application with its status changes, oldest first. */
  async getApplication(
    auth0UserId: string,
    applicationId: string,
  ): Promise<ApplicationDetail> {
    this.logger.log(
      `Getting application ${applicationId} for user ${auth0UserId}`,
    );

    try {
      const application = await this.prisma.cvApplication.findFirst({
        where: { id: applicationId, auth0_user_id: auth0UserId },
        include: {
          cv_metadata: CV_SELECT,
          events: {
            select: {
              id: true,
              from_status: true,
              to_status: true,
              created_at: true,
            },
            // A status change is dated after the latest event; "added" goes
            // first for the backfilled events of an application the
            // migration dated both at the same time.
            orderBy: [
              { created_at: 'asc' },
              { from_status: { sort: 'asc', nulls: 'first' } },
            ],
          },
        },
      });

      if (!application) {
        throw this.applicationNotFound(applicationId);
      }

      const { events, ...row } = application;
      return { ...withCv(row), events };
    } catch (error) {
      return this.unexpected(
        error,
        'getting the application',
        `application ${applicationId} of user ${auth0UserId}`,
      );
    }
  }

  /**
   * Creates the application with its first event (added with its status)
   * and its stage. With a CV: 404 unless it is the caller's, and its
   * `application_count` goes up. With a posting: 404 when it does not
   * exist; the company, job title and URL default to the posting's and the
   * source to {@link JOBS_FOR_YOU_SOURCE}, and the user's job state for it
   * is marked applied in the same transaction. One application per user and
   * posting: an existing one is returned unchanged, with `created` false.
   */
  async createApplication(
    auth0UserId: string,
    dto: CreateApplicationDto,
  ): Promise<{ application: ApplicationWithCv; created: boolean }> {
    const { cv_id: cvId, posting_id: postingId, ...fields } = dto;
    this.logger.log(
      `Creating application for user ${auth0UserId}${cvId ? ` and CV ${cvId}` : ''}${postingId ? ` for posting ${postingId}` : ''}`,
    );

    try {
      if (postingId) {
        const existing = await this.findPostingApplication(
          auth0UserId,
          postingId,
        );
        if (existing) {
          return { application: existing, created: false };
        }
      }

      const status = fields.status ?? CvApplicationStatus.APPLIED;
      const application = await this.prisma.$transaction(async (tx) => {
        // Locked until the transaction ends, so a posting deleted meanwhile
        // is not found here (404) instead of failing the insert. A posting
        // another user pasted is private to them: not found either.
        const [posting] = postingId
          ? await tx.$queryRaw<
              Array<{ company: string; title: string; url: string }>
            >`
              SELECT p.company, p.title, p.url
              FROM "user_content"."job_postings" p
              WHERE p.id = ${postingId}
                AND (p.source <> ${MANUAL_POSTING_SOURCE}
                  OR EXISTS (
                    SELECT 1 FROM "user_content"."user_job_states" s
                    WHERE s.posting_id = p.id
                      AND s.auth0_user_id = ${auth0UserId}
                  ))
              FOR KEY SHARE OF p
            `
          : [];
        if (postingId && !posting) {
          throw new NotFoundException({
            message: `Job posting with ID "${postingId}" not found.`,
            code: 'JOB_POSTING_ID_NOT_FOUND',
            params: { postingId },
          });
        }
        // A posting may have an empty company, title or url ('' when not
        // http(s)): no company is "Unknown company", the others null.
        const companyName =
          fields.company_name ??
          (posting && (posting.company || UNKNOWN_COMPANY));
        if (!companyName) {
          throw new BadRequestException({
            message: 'company_name is required without posting_id.',
            code: 'COMPANY_NAME_REQUIRED',
          });
        }
        if (cvId) {
          await this.addToCvCount(tx, auth0UserId, cvId, 1);
        }
        const created = await tx.cvApplication.create({
          data: {
            auth0_user_id: auth0UserId,
            cv_metadata_id: cvId ?? null,
            posting_id: postingId ?? null,
            company_name: companyName,
            job_title: fields.job_title ?? (posting?.title || null),
            application_date: new Date(fields.application_date),
            status,
            stage: nextApplicationStage(status, CvApplicationStage.APPLIED),
            notes: fields.notes,
            application_url: fields.application_url ?? (posting?.url || null),
            contact_person: fields.contact_person,
            follow_up_date: fields.follow_up_date
              ? new Date(fields.follow_up_date)
              : null,
            priority: fields.priority,
            source: fields.source ?? (posting ? JOBS_FOR_YOU_SOURCE : null),
            events: { create: { from_status: null, to_status: status } },
          },
          include: { cv_metadata: CV_SELECT },
        });
        if (postingId) {
          await this.markPostingApplied(tx, auth0UserId, postingId);
        }
        return created;
      });

      this.logger.log(
        `Successfully created application with ID: ${application.id} for user ${auth0UserId}`,
      );
      return { application: withCv(application), created: true };
    } catch (error) {
      // Another request made the application for this posting meanwhile.
      if (postingId && isUniqueViolation(error)) {
        const existing = await this.findPostingApplication(
          auth0UserId,
          postingId,
        ).catch((retryError: unknown) =>
          this.unexpected(
            retryError,
            'creating the application',
            `user ${auth0UserId}`,
          ),
        );
        if (existing) {
          return { application: existing, created: false };
        }
      }
      return this.unexpected(
        error,
        'creating the application',
        `user ${auth0UserId}`,
      );
    }
  }

  /**
   * Updates the given fields. A new status writes one event (old to new)
   * and the new stage; a new `cv_id` (404 unless the caller's) moves the
   * application from the old CV's count to the new one's, and null removes
   * the CV.
   */
  async updateApplication(
    auth0UserId: string,
    applicationId: string,
    dto: UpdateApplicationDto,
    cvId?: string,
  ): Promise<ApplicationWithCv> {
    this.logger.log(
      `Updating application ${applicationId} for user ${auth0UserId}`,
    );

    try {
      const application = await this.writeUpdate(
        auth0UserId,
        applicationId,
        dto,
        cvId,
      );
      this.logger.log(
        `Successfully updated application ${applicationId} for user ${auth0UserId}`,
      );
      return application;
    } catch (error) {
      return this.unexpected(
        error,
        'updating the application',
        `application ${applicationId} of user ${auth0UserId}`,
      );
    }
  }

  /**
   * Deletes the application and its events; its CV's count goes down. An
   * application made from a posting also clears the user's applied mark on
   * it, so a saved job is back among the saved jobs and Jobs For You no
   * longer shows it as applied; no other mark is touched.
   */
  async deleteApplication(
    auth0UserId: string,
    applicationId: string,
    cvId?: string,
  ): Promise<void> {
    this.logger.log(
      `Deleting application ${applicationId} for user ${auth0UserId}`,
    );

    try {
      await this.writeDelete(auth0UserId, applicationId, cvId);
      this.logger.log(
        `Successfully deleted application ${applicationId} for user ${auth0UserId}`,
      );
    } catch (error) {
      this.unexpected(
        error,
        'deleting the application',
        `application ${applicationId} of user ${auth0UserId}`,
      );
    }
  }

  /**
   * `POST /applications/bulk`: moves or deletes each named application on
   * its own, in request order, exactly as PATCH and DELETE do (row lock,
   * stage rule, one event per real status change, CV counts). A failure of
   * one never undoes another: an id that is not one of the caller's
   * applications fails as `not_found`, any other failure as `error`.
   */
  async applyBulkAction(
    auth0UserId: string,
    dto: BulkApplicationActionDto,
  ): Promise<BulkApplicationActionResultDto> {
    const result: BulkApplicationActionResultDto = {
      succeeded: [],
      failed: [],
      applications: [],
    };
    for (const id of dto.ids) {
      try {
        if (dto.action === 'move') {
          result.applications.push(
            await this.writeUpdate(auth0UserId, id, { status: dto.status }),
          );
        } else {
          await this.writeDelete(auth0UserId, id);
        }
        result.succeeded.push(id);
      } catch (error) {
        if (error instanceof NotFoundException) {
          result.failed.push({ id, reason: 'not_found' });
        } else {
          this.logger.error(
            `Error in bulk ${dto.action} of application ${id} for user ${auth0UserId}: ${(error as Error).message}`,
            (error as Error).stack,
          );
          result.failed.push({ id, reason: 'error' });
        }
      }
    }
    this.logger.log(
      `Bulk ${dto.action} of ${dto.ids.length} applications for user ${auth0UserId}: ${result.succeeded.length} succeeded, ${result.failed.length} failed`,
    );
    return result;
  }

  /**
   * The write of {@link updateApplication}, without its logs and error
   * mapping (a bulk action logs once per request).
   */
  private async writeUpdate(
    auth0UserId: string,
    applicationId: string,
    dto: UpdateApplicationDto,
    cvId?: string,
  ): Promise<ApplicationWithCv> {
    const { cv_id: newCvId, ...fields } = dto;
    const application = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockApplication(
        tx,
        auth0UserId,
        applicationId,
        cvId,
      );

      const data: Prisma.CvApplicationUncheckedUpdateInput = { ...fields };
      if (fields.application_date) {
        data.application_date = new Date(fields.application_date);
      }
      if (fields.follow_up_date) {
        data.follow_up_date = new Date(fields.follow_up_date);
      }
      if (fields.status && fields.status !== current.status) {
        // From the stage the current status implies (an open status sets
        // it), so a status changed without its stage, by a release that
        // predates the column, does not leave the stage behind.
        const currentStage = nextApplicationStage(
          current.status,
          current.stage,
        );
        data.stage = nextApplicationStage(fields.status, currentStage);
        // Dated after the application's latest event, read under the row
        // lock, so its history is in time order whatever the clocks or
        // transaction start times.
        const latest = await tx.cvApplicationEvent.findFirst({
          where: { application_id: applicationId },
          orderBy: { created_at: 'desc' },
          select: { created_at: true },
        });
        data.events = {
          create: {
            from_status: current.status,
            to_status: fields.status,
            created_at: new Date(
              Math.max(Date.now(), (latest?.created_at.getTime() ?? 0) + 1),
            ),
          },
        };
      }
      if (newCvId !== undefined && newCvId !== current.cv_metadata_id) {
        // In CV id order, so two opposite moves at once lock the two CVs
        // in the same order and cannot deadlock.
        const counts = [
          { id: newCvId, delta: 1 as const },
          { id: current.cv_metadata_id, delta: -1 as const },
        ].flatMap(({ id, delta }) => (id ? [{ id, delta }] : []));
        counts.sort((a, b) => (a.id < b.id ? -1 : 1));
        for (const { id, delta } of counts) {
          await this.addToCvCount(tx, auth0UserId, id, delta);
        }
        data.cv_metadata_id = newCvId;
      }

      return tx.cvApplication.update({
        where: { id: applicationId },
        data,
        include: { cv_metadata: CV_SELECT },
      });
    });
    return withCv(application);
  }

  /**
   * The write of {@link deleteApplication}, without its logs and error
   * mapping (a bulk action logs once per request).
   */
  private async writeDelete(
    auth0UserId: string,
    applicationId: string,
    cvId?: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lockApplication(
        tx,
        auth0UserId,
        applicationId,
        cvId,
      );
      await tx.cvApplication.delete({ where: { id: applicationId } });
      if (current.cv_metadata_id) {
        await this.addToCvCount(tx, auth0UserId, current.cv_metadata_id, -1);
      }
      if (current.posting_id) {
        await tx.userJobState.updateMany({
          where: {
            auth0_user_id: auth0UserId,
            posting_id: current.posting_id,
            applied_at: { not: null },
          },
          data: { applied_at: null },
        });
      }
    });
  }

  /** @throws NotFoundException if the CV is not the caller's */
  private async verifyCvOwnership(
    auth0UserId: string,
    cvId: string,
  ): Promise<void> {
    const cv = await this.prisma.cvMetadata.findUnique({
      where: { id: cvId, auth0_user_id: auth0UserId },
      select: { id: true },
    });
    if (!cv) {
      throw this.cvNotFound(cvId);
    }
  }

  /**
   * The caller's application for the posting, if any, unchanged. Applied
   * means having an application, so the job is marked applied again (as
   * for a new one) when the user unmarked it in Jobs For You since.
   */
  private async findPostingApplication(
    auth0UserId: string,
    postingId: string,
  ): Promise<ApplicationWithCv | null> {
    const application = await this.prisma.cvApplication.findFirst({
      where: { auth0_user_id: auth0UserId, posting_id: postingId },
      include: { cv_metadata: CV_SELECT },
    });
    if (!application) {
      return null;
    }
    await this.markPostingApplied(this.prisma, auth0UserId, postingId);
    return withCv(application);
  }

  /**
   * Marks the user's Jobs For You state for the posting applied, as
   * `POST postings/:postingId/applied` does: `applied_at` set to now only
   * while it is null, no other mark touched. A posting not in the user's
   * feed gets a state row, found now, applied. One statement: the conflict
   * locks an existing row, so a feed prune cannot delete it unmarked
   * between finding it and marking it.
   */
  private async markPostingApplied(
    tx: Prisma.TransactionClient,
    auth0UserId: string,
    postingId: string,
  ): Promise<void> {
    // Prisma binds a Date as timestamptz; the columns hold UTC timestamps.
    const now = Prisma.sql`${new Date()}::timestamptz AT TIME ZONE 'UTC'`;
    await tx.$executeRaw`
      INSERT INTO "user_content"."user_job_states" AS s
        (id, auth0_user_id, posting_id, applied_at, first_found_at,
         last_found_at, created_at, updated_at)
      VALUES (${randomUUID()}, ${auth0UserId}, ${postingId}, ${now}, ${now},
              ${now}, ${now}, ${now})
      ON CONFLICT (auth0_user_id, posting_id) DO UPDATE
      SET applied_at = COALESCE(s.applied_at, EXCLUDED.applied_at),
          updated_at = CASE WHEN s.applied_at IS NULL
            THEN EXCLUDED.updated_at ELSE s.updated_at END
    `;
  }

  /**
   * Adds `delta` to the `application_count` of the caller's CV `cvId`.
   * Adding is also the ownership check: 404 when the CV is not theirs. The
   * write locks the CV until the transaction ends, so it cannot be deleted
   * before the application names it.
   */
  private async addToCvCount(
    tx: Prisma.TransactionClient,
    auth0UserId: string,
    cvId: string,
    delta: 1 | -1,
  ): Promise<void> {
    // Raw SQL, because a Prisma update would bump the CV's `updated_at` and
    // lock an open editor into "Changed elsewhere" on its next autosave.
    const count = await tx.$executeRaw`
      UPDATE "user_content"."cv_metadata"
      SET application_count = application_count + ${delta}::int
      WHERE "id" = ${cvId} AND "auth0_user_id" = ${auth0UserId}
    `;
    if (count === 0 && delta > 0) {
      throw this.cvNotFound(cvId);
    }
  }

  /**
   * Reads the caller's application (of CV `cvId` when given) and locks it
   * until the transaction ends, so two changes at once each see the status
   * the other wrote. 404 when it is not found.
   */
  private async lockApplication(
    tx: Prisma.TransactionClient,
    auth0UserId: string,
    applicationId: string,
    cvId?: string,
  ): Promise<LockedApplication> {
    const [application] = await tx.$queryRaw<LockedApplication[]>`
      SELECT status, stage, cv_metadata_id, posting_id
      FROM "user_content"."cv_applications"
      WHERE id = ${applicationId} AND auth0_user_id = ${auth0UserId}
      ${cvId !== undefined ? Prisma.sql`AND cv_metadata_id = ${cvId}` : Prisma.empty}
      FOR NO KEY UPDATE
    `;
    if (!application) {
      throw this.applicationNotFound(applicationId);
    }
    return application;
  }

  private cvNotFound(cvId: string): NotFoundException {
    return new NotFoundException({
      message: `CV with ID "${cvId}" not found or you do not have access to it.`,
      code: 'CV_ID_NOT_ACCESSIBLE',
      params: { cvId },
    });
  }

  private applicationNotFound(applicationId: string): NotFoundException {
    return new NotFoundException({
      message: `Application with ID "${applicationId}" not found or you do not have access to it.`,
      code: 'APPLICATION_ID_NOT_FOUND',
      params: { applicationId },
    });
  }

  /**
   * Rethrows an HTTP error; logs any other with `subject` and answers 500
   * without its details.
   */
  private unexpected(error: unknown, action: string, subject: string): never {
    if (error instanceof HttpException) {
      throw error;
    }
    this.logger.error(
      `Error ${action} (${subject}): ${(error as Error).message}`,
      (error as Error).stack,
    );
    throw new InternalServerErrorException(
      `An unexpected error occurred while ${action}.`,
    );
  }
}
