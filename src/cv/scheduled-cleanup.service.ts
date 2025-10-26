import { Injectable, OnModuleInit } from '@nestjs/common';
import { ThumbnailCleanupService } from './thumbnail-cleanup.service';
import { LoggerService } from '../logger/logger.service';
import cron from 'node-cron';

@Injectable()
export class ScheduledCleanupService implements OnModuleInit {
  constructor(
    private readonly thumbnailCleanupService: ThumbnailCleanupService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('cv');
  }

  onModuleInit() {
    // Run thumbnail cleanup every Sunday at 2 AM
    // Cron format: second minute hour day month weekday
    // '0 2 * * 0' = At 02:00 on Sunday
    cron.schedule('0 2 * * 0', async () => {
      this.logger.log('Starting scheduled thumbnail cleanup (weekly)...');
      try {
        const result =
          await this.thumbnailCleanupService.cleanupOrphanedThumbnails(false);
        this.logger.log(
          `Scheduled thumbnail cleanup complete: ${result.successfullyDeleted} deleted, ${result.failedToDelete} failed out of ${result.totalOrphaned} orphaned`,
        );
        if (result.errors.length > 0) {
          this.logger.warn(
            `Thumbnail cleanup encountered ${result.errors.length} errors`,
          );
          result.errors.forEach((err) => {
            this.logger.warn(`  - ${err.url}: ${err.error}`);
          });
        }
      } catch (error) {
        this.logger.error(
          `Scheduled thumbnail cleanup failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    });

    this.logger.log(
      'Scheduled thumbnail cleanup task registered (Sundays at 2 AM)',
    );
  }
}
