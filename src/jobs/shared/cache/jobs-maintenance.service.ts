import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import cron, { type ScheduledTask } from 'node-cron';
import { LoggerService } from '../../../logger/logger.service';
import { JobCacheService } from './job-cache.service';

/** Daily at 03:15 server time. */
export const JOBS_MAINTENANCE_CRON = '15 3 * * *';

/**
 * Best-effort housekeeping for the jobs caches.
 *
 * Deletes expired job requirement rows once a day. Nothing depends on this
 * running: the TTL is enforced on read, so on hosts where an in-process timer
 * may not fire (for example an idle, CPU-throttled Cloud Run instance) the
 * only cost is a larger table. Skipped entirely when `NODE_ENV === 'test'`.
 */
@Injectable()
export class JobsMaintenanceService implements OnModuleInit, OnModuleDestroy {
  private task?: ScheduledTask;

  constructor(
    private readonly jobCache: JobCacheService,
    private readonly logger: LoggerService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    this.task = cron.schedule(JOBS_MAINTENANCE_CRON, () =>
      this.cleanExpiredRequirements(),
    );
    this.logger.log(
      `Jobs cache cleanup scheduled (${JOBS_MAINTENANCE_CRON}, best effort)`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.task?.stop();
  }

  /**
   * Runs {@link JobCacheService.cleanExpired}, logging instead of throwing.
   *
   * @returns Deleted row count, or `null` when the cleanup failed
   */
  async cleanExpiredRequirements(): Promise<number | null> {
    try {
      return await this.jobCache.cleanExpired();
    } catch (error) {
      this.logger.error(
        `Jobs cache cleanup failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }
}
