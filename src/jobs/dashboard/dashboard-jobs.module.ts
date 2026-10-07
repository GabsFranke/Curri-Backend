import { Module } from '@nestjs/common';
import { BillingModule } from '../../billing/billing.module';
import { CvModule } from '../../cv/cv.module';
import { DatabaseModule } from '../../database/database.module';
import { LlmProxyModule } from '../../llm-proxy/llm-proxy.module';
import { JobsSharedModule } from '../shared/jobs-shared.module';
import { DashboardJobsController } from './dashboard-jobs.controller';
import { DashboardJobsService } from './dashboard-jobs.service';
import { HiddenJobsService } from './hidden-jobs.service';
import { JobMatchResultsService } from './job-match-results.service';
import { JobsBillingService } from './jobs-billing.service';
import { JobsUserStateService } from './jobs-user-state.service';
import { QueryBuilderService } from './query-builder.service';

/**
 * Authenticated Jobs For You routes under `dashboard/jobs` (search status,
 * search, query building, matching, hide and tailor).
 */
@Module({
  imports: [
    JobsSharedModule,
    BillingModule,
    CvModule,
    DatabaseModule,
    LlmProxyModule,
  ],
  controllers: [DashboardJobsController],
  providers: [
    DashboardJobsService,
    QueryBuilderService,
    JobsBillingService,
    JobsUserStateService,
    JobMatchResultsService,
    HiddenJobsService,
  ],
})
export class DashboardJobsModule {}
