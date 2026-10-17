import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../database/database.module';
import { SearchDraftModule } from '../draft/search-draft.module';
import { SavedSearchesController } from './saved-searches.controller';
import { SavedSearchesService } from './saved-searches.service';

/**
 * Authenticated saved search routes under `dashboard/jobs` (contract 3.3):
 * `saved-searches` and `saved-searches/:id/apply`.
 */
@Module({
  imports: [SearchDraftModule, DatabaseModule],
  controllers: [SavedSearchesController],
  providers: [SavedSearchesService],
})
export class SavedSearchesModule {}
