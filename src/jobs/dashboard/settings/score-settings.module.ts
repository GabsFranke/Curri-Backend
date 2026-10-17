import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../database/database.module';
import { JobsDashboardCoreModule } from '../core/jobs-dashboard-core.module';
import { JobRunsModule } from '../runs/job-runs.module';
import { ScoreSettingsController } from './score-settings.controller';
import { ScoreSettingsService } from './score-settings.service';

/** Authenticated `score-settings` routes under `dashboard/jobs`. */
@Module({
  imports: [JobsDashboardCoreModule, JobRunsModule, DatabaseModule],
  controllers: [ScoreSettingsController],
  providers: [ScoreSettingsService],
})
export class ScoreSettingsModule {}
