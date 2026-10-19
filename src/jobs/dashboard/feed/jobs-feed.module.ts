import { Module } from '@nestjs/common';
import { CvModule } from '../../../cv/cv.module';
import { DatabaseModule } from '../../../database/database.module';
import { JobsSharedModule } from '../../shared/jobs-shared.module';
import { PublicJobsModule } from '../../public/public-jobs.module';
import { JobsDashboardCoreModule } from '../core/jobs-dashboard-core.module';
import { RunResultsWriter } from '../runs/run-results.writer';
import { BoardImportService } from './board-import.service';
import { JobFeedService } from './job-feed.service';
import { JobStatesService } from './job-states.service';
import { JobTailorService } from './job-tailor.service';
import { JobsFeedController } from './jobs-feed.controller';
import { JobsStatusService } from './jobs-status.service';
import { SalaryOptionsService } from './salary-options.service';

/**
 * Authenticated feed routes under `dashboard/jobs` (contract 3.3):
 * `search-status`, `feed` (and `feed/board-import`, the public board's
 * jobs into the inbox), `postings/:postingId` and its state mutations and
 * tailor.
 */
@Module({
  imports: [
    JobsDashboardCoreModule,
    JobsSharedModule,
    DatabaseModule,
    CvModule,
    PublicJobsModule,
  ],
  controllers: [JobsFeedController],
  providers: [
    BoardImportService,
    // Stateless; the import caps the inbox with its prune.
    RunResultsWriter,
    JobsStatusService,
    JobFeedService,
    JobStatesService,
    JobTailorService,
    SalaryOptionsService,
  ],
})
export class JobsFeedModule {}
