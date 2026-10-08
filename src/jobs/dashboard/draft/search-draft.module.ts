import { Module } from '@nestjs/common';
import { JobsSharedModule } from '../../shared/jobs-shared.module';
import { JobsDashboardCoreModule } from '../core/jobs-dashboard-core.module';

/**
 * Authenticated search draft routes under `dashboard/jobs` (contract 3.3):
 * `search-draft`, `search-draft/suggest` and `queries/build`.
 */
@Module({
  imports: [JobsDashboardCoreModule, JobsSharedModule],
  controllers: [],
  providers: [],
})
export class SearchDraftModule {}
