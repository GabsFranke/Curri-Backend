import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

/**
 * "Not interested" jobs. `JobSearchService` excludes them from every later
 * search of the user.
 */
@Injectable()
export class HiddenJobsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Hides a job. Idempotent: hiding it again changes nothing. */
  async hide(userId: string, source: string, jobId: string): Promise<void> {
    await this.prisma.hiddenJob.upsert({
      where: {
        auth0_user_id_source_external_job_id: {
          auth0_user_id: userId,
          source,
          external_job_id: jobId,
        },
      },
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
