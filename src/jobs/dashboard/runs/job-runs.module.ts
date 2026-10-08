import { Module } from '@nestjs/common';
import { JobsSharedModule } from '../../shared/jobs-shared.module';
import { JobsDashboardCoreModule } from '../core/jobs-dashboard-core.module';

/**
 * Authenticated background run routes under `dashboard/jobs` (contract 3.3):
 * `search-runs` and `match-runs`, with their in-process workers.
 */
@Module({
  imports: [JobsDashboardCoreModule, JobsSharedModule],
  controllers: [],
  providers: [],
})
export class JobRunsModule {}
