import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../database/database.module';
import { JobsSharedModule } from '../../shared/jobs-shared.module';
import { JobsDashboardCoreModule } from '../core/jobs-dashboard-core.module';
import { SearchDraftController } from './search-draft.controller';
import { SearchDraftService } from './search-draft.service';

/**
 * Authenticated search draft routes under `dashboard/jobs` (contract 3.3):
 * `search-draft`, `search-draft/suggest` and `queries/build`. Exports
 * {@link SearchDraftService} for applying saved searches.
 */
@Module({
  imports: [JobsDashboardCoreModule, JobsSharedModule, DatabaseModule],
  controllers: [SearchDraftController],
  providers: [SearchDraftService],
  exports: [SearchDraftService],
})
export class SearchDraftModule {}
