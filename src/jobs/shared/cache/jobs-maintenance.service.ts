import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import cron, { type ScheduledTask } from 'node-cron';
import { LoggerService } from '../../../logger/logger.service';
import { JobPostingsService } from '../postings/job-postings.service';
import {
  DAY_MS,
  POSTING_RETENTION_DAYS,
  QUERY_LOG_RETENTION_DAYS,
} from '../postings/posting.constants';
import { ProviderQueryLogService } from '../postings/provider-query-log.service';
import { JobCacheService } from './job-cache.service';

/** Daily at 03:15 server time. */
export const JOBS_MAINTENANCE_CRON = '15 3 * * *';

/**
 * Best-effort housekeeping for the jobs caches.
 *
 * Once a day it deletes expired job requirement rows, query-log entries
 * older than {@link QUERY_LOG_RETENTION_DAYS} days, and postings not seen
 * for {@link POSTING_RETENTION_DAYS} days that no board lists and no user's
 * feed holds. Nothing depends on this running: freshness is enforced on
 * read, so on hosts where an in-process timer may not fire (for example an
 * idle, CPU-throttled Cloud Run instance) the only cost is larger tables.
 * Skipped entirely when `NODE_ENV === 'test'`.
 */
@Injectable()
export class JobsMaintenanceService implements OnModuleInit, OnModuleDestroy {
  private task?: ScheduledTask;

  constructor(
    private readonly jobCache: JobCacheService,
    private readonly queryLog: ProviderQueryLogService,
    private readonly postings: JobPostingsService,
    private readonly logger: LoggerService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    this.task = cron.schedule(JOBS_MAINTENANCE_CRON, () =>
      this.runDailyCleanup(),
    );
    this.logger.log(
      `Jobs cache cleanup scheduled (${JOBS_MAINTENANCE_CRON}, best effort)`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.task?.stop();
  }

  /** Every cleanup; each logs its own failure, so this never throws. */
  async runDailyCleanup(): Promise<void> {
    await this.cleanExpiredRequirements();
    await this.cleanOldQueryLog();
    await this.cleanUnusedPostings();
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
      this.logFailure('Jobs cache cleanup', error);
      return null;
    }
  }

  /**
   * Deletes query-log entries fetched more than
   * {@link QUERY_LOG_RETENTION_DAYS} days before `now`, logging instead of
   * throwing.
   *
   * @returns Deleted row count, or `null` when the cleanup failed
   */
  async cleanOldQueryLog(now: Date = new Date()): Promise<number | null> {
    try {
      return await this.queryLog.deleteOlderThan(
        new Date(now.getTime() - QUERY_LOG_RETENTION_DAYS * DAY_MS),
      );
    } catch (error) {
      this.logFailure('Query log cleanup', error);
      return null;
    }
  }

  /**
   * Deletes postings not seen for {@link POSTING_RETENTION_DAYS} days before
   * `now` that no board lists and no user's feed holds
   * ({@link JobPostingsService.deleteUnusedSeenBefore}), and logs how many;
   * a failure is logged instead of thrown. Closed postings of a board
   * site are left alone here, however long unseen: the board index job's
   * prune deletes them, a day after closing.
   *
   * @returns Deleted row count, or `null` when the cleanup failed
   */
  async cleanUnusedPostings(now: Date = new Date()): Promise<number | null> {
    try {
      const deleted = await this.postings.deleteUnusedSeenBefore(
        new Date(now.getTime() - POSTING_RETENTION_DAYS * DAY_MS),
      );
      this.logger.log(
        `Unused posting cleanup: ${deleted} postings deleted (not seen for ${POSTING_RETENTION_DAYS} days, listed by no board, held by no feed)`,
      );
      return deleted;
    } catch (error) {
      this.logFailure('Unused posting cleanup', error);
      return null;
    }
  }

  private logFailure(what: string, error: unknown): void {
    this.logger.error(
      `${what} failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      error instanceof Error ? error.stack : undefined,
    );
  }
}
