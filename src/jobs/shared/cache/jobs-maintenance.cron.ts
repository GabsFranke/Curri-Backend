import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import cron, { type ScheduledTask } from 'node-cron';
import { LoggerService } from '../../../logger/logger.service';
import { JobsMaintenanceService } from './jobs-maintenance.service';

/** Daily at 03:15 server time. */
export const JOBS_MAINTENANCE_CRON = '15 3 * * *';

/**
 * The web service's schedule of the daily jobs cleanup
 * ({@link JobsMaintenanceService.runDailyCleanup}): at 03:15 in process, on
 * each instance. Best effort: an idle, CPU-throttled Cloud Run instance may
 * not fire it, and the board index job runs the same cleanup at the end of
 * each run. A class of its own so that the board index job's module holds
 * the cleanup without this cron. Skipped entirely when
 * `NODE_ENV === 'test'`; stopped on shutdown.
 */
@Injectable()
export class JobsMaintenanceCron implements OnModuleInit, OnModuleDestroy {
  private task?: ScheduledTask;

  constructor(
    private readonly maintenance: JobsMaintenanceService,
    private readonly logger: LoggerService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    this.task = cron.schedule(JOBS_MAINTENANCE_CRON, () =>
      this.maintenance.runDailyCleanup(),
    );
    this.logger.log(
      `Jobs cache cleanup scheduled (${JOBS_MAINTENANCE_CRON}, best effort)`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.task?.stop();
  }
}
