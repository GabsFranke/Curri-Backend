import { Module } from '@nestjs/common';

/**
 * Authenticated saved-searches and saved-jobs routes under `dashboard/jobs`.
 * Imported before `DashboardJobsModule` by `JobsModule` so its literal
 * routes register first.
 */
@Module({})
export class SavedJobsModule {}
