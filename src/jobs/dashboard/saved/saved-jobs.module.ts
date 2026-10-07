import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../database/database.module';
import { JobsSharedModule } from '../../shared/jobs-shared.module';
import { SavedJobsController } from './saved-jobs.controller';
import { SavedJobsService } from './saved-jobs.service';
import { SavedSearchesService } from './saved-searches.service';

/**
 * Authenticated saved-searches and saved-jobs routes under `dashboard/jobs`.
 * Imported before `DashboardJobsModule` by `JobsModule` so its literal
 * routes register first.
 */
@Module({
  imports: [JobsSharedModule, DatabaseModule],
  controllers: [SavedJobsController],
  providers: [SavedSearchesService, SavedJobsService],
})
export class SavedJobsModule {}
