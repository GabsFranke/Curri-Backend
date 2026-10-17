import { Module } from '@nestjs/common';
import { CvModule } from '../../../cv/cv.module';
import { DatabaseModule } from '../../../database/database.module';
import { JobsSharedModule } from '../../shared/jobs-shared.module';
import { JobsDashboardCoreModule } from '../core/jobs-dashboard-core.module';
import { JobFeedService } from './job-feed.service';
import { JobStatesService } from './job-states.service';
import { JobTailorService } from './job-tailor.service';
import { JobsFeedController } from './jobs-feed.controller';
import { JobsStatusService } from './jobs-status.service';
import { SalaryOptionsService } from './salary-options.service';

/**
 * Authenticated feed routes under `dashboard/jobs` (contract 3.3):
 * `search-status`, `feed`, `postings/:postingId` and its state mutations
 * and tailor.
 */
@Module({
  imports: [
    JobsDashboardCoreModule,
    JobsSharedModule,
    DatabaseModule,
    CvModule,
  ],
  controllers: [JobsFeedController],
  providers: [
    JobsStatusService,
    JobFeedService,
    JobStatesService,
    JobTailorService,
    SalaryOptionsService,
  ],
})
export class JobsFeedModule {}
