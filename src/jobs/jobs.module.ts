import { Module } from '@nestjs/common';
import { DashboardJobsModule } from './dashboard/dashboard-jobs.module';
import { SavedJobsModule } from './dashboard/saved/saved-jobs.module';
import { PublicJobsModule } from './public/public-jobs.module';
import { JobsSharedModule } from './shared/jobs-shared.module';

/**
 * Root of the Jobs For You feature.
 *
 * Import order matters: Nest registers routes module by module, and
 * `SavedJobsModule` must come before `DashboardJobsModule` so the literal
 * `dashboard/jobs/saved-jobs/...` routes win over the parameterized
 * `dashboard/jobs/:source/:jobId/...` routes with the same segment count.
 */
@Module({
  imports: [
    JobsSharedModule,
    PublicJobsModule,
    SavedJobsModule,
    DashboardJobsModule,
  ],
  exports: [JobsSharedModule],
})
export class JobsModule {}
