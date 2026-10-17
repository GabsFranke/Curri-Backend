import { Module } from '@nestjs/common';
import { SearchDraftModule } from './dashboard/draft/search-draft.module';
import { JobsFeedModule } from './dashboard/feed/jobs-feed.module';
import { JobRunsModule } from './dashboard/runs/job-runs.module';
import { SavedSearchesModule } from './dashboard/saved/saved-searches.module';
import { ScoreSettingsModule } from './dashboard/settings/score-settings.module';
import { PublicJobsModule } from './public/public-jobs.module';
import { JobsSharedModule } from './shared/jobs-shared.module';

/**
 * Root of the Jobs For You feature: the public board and the authenticated
 * dashboard modules (feed, runs, search draft, saved searches, scoring
 * settings).
 */
@Module({
  imports: [
    JobsSharedModule,
    PublicJobsModule,
    JobsFeedModule,
    JobRunsModule,
    SearchDraftModule,
    SavedSearchesModule,
    ScoreSettingsModule,
  ],
  exports: [JobsSharedModule],
})
export class JobsModule {}
