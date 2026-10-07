import { HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { jobsHttpError } from '../dto/jobs-http-errors';

/** Most hidden jobs one user may keep (contract `HIDDEN_JOBS_LIMIT`). */
export const MAX_HIDDEN_JOBS = 2000;

/**
 * "Not interested" jobs. `JobSearchService` excludes them from every later
 * search of the user.
 *
 * The limit is checked before an insert, so it is a soft cap under
 * concurrent hides, which is enough to bound the table per user.
 */
@Injectable()
export class HiddenJobsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Hides a job. Idempotent: hiding it again changes nothing.
   *
   * @throws 409 `HIDDEN_JOBS_LIMIT` when this would insert row 2001.
   */
  async hide(userId: string, source: string, jobId: string): Promise<void> {
    const where = {
      auth0_user_id_source_external_job_id: {
        auth0_user_id: userId,
        source,
        external_job_id: jobId,
      },
    };

    const existing = await this.prisma.hiddenJob.findUnique({
      where,
      select: { id: true },
    });
    if (!existing) {
      const count = await this.prisma.hiddenJob.count({
        where: { auth0_user_id: userId },
      });
      if (count >= MAX_HIDDEN_JOBS) {
        throw jobsHttpError(
          'HIDDEN_JOBS_LIMIT',
          HttpStatus.CONFLICT,
          `You can hide at most ${MAX_HIDDEN_JOBS} jobs.`,
          { maxHiddenJobs: MAX_HIDDEN_JOBS },
        );
      }
    }

    await this.prisma.hiddenJob.upsert({
      where,
      create: { auth0_user_id: userId, source, external_job_id: jobId },
      update: {},
    });
  }

  /** Shows a hidden job again (undo). Idempotent: nothing hidden is fine. */
  async unhide(userId: string, source: string, jobId: string): Promise<void> {
    await this.prisma.hiddenJob.deleteMany({
      where: { auth0_user_id: userId, source, external_job_id: jobId },
    });
  }
}
