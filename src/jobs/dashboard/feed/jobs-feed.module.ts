import { Module } from '@nestjs/common';
import { JobsSharedModule } from '../../shared/jobs-shared.module';
import { JobsDashboardCoreModule } from '../core/jobs-dashboard-core.module';

/**
 * Authenticated feed routes under `dashboard/jobs` (contract 3.3):
 * `search-status`, `feed`, `postings/:postingId` and its state mutations
 * and tailor.
 */
@Module({
  imports: [JobsDashboardCoreModule, JobsSharedModule],
  controllers: [],
  providers: [],
})
export class JobsFeedModule {}
