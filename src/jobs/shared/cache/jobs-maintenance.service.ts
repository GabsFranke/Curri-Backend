import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { JobPostingsService } from '../postings/job-postings.service';
import {
  DAY_MS,
  POSTING_RETENTION_DAYS,
  QUERY_LOG_RETENTION_DAYS,
} from '../postings/posting.constants';
import { ProviderQueryLogService } from '../postings/provider-query-log.service';
import { JobCacheService } from './job-cache.service';

/**
 * Best-effort housekeeping for the jobs caches.
 *
 * {@link runDailyCleanup} deletes expired job requirement rows, query-log
 * entries older than {@link QUERY_LOG_RETENTION_DAYS} days, and postings
 * not seen for {@link POSTING_RETENTION_DAYS} days that no board lists and
 * no user's feed holds. It runs in two places, and running it twice is
 * harmless: at the end of each board index run (`BoardIndexJob`, the
 * daily `curri-board-index` Cloud Run Job), and at 03:15 on each web
 * instance (`JobsMaintenanceCron`), whose in-process timer an idle,
 * CPU-throttled Cloud Run instance may not fire. Nothing depends on it:
 * freshness is enforced on read, so a missed day only leaves larger
 * tables. This class schedules nothing itself, so the board index job's
 * module can hold it without the cron.
 */
@Injectable()
export class JobsMaintenanceService {
  constructor(
    private readonly jobCache: JobCacheService,
    private readonly queryLog: ProviderQueryLogService,
    private readonly postings: JobPostingsService,
    private readonly logger: LoggerService,
  ) {}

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
