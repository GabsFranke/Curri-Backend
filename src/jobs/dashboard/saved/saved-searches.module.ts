import { Module } from '@nestjs/common';
import { JobsSharedModule } from '../../shared/jobs-shared.module';
import { JobsDashboardCoreModule } from '../core/jobs-dashboard-core.module';

/**
 * Authenticated saved search routes under `dashboard/jobs` (contract 3.3):
 * `saved-searches` and `saved-searches/:id/apply`.
 */
@Module({
  imports: [JobsDashboardCoreModule, JobsSharedModule],
  controllers: [],
  providers: [],
})
export class SavedSearchesModule {}
