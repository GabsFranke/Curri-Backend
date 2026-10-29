import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../database/database.module';
import { JobsSharedModule } from '../../shared/jobs-shared.module';
import { JobsDashboardCoreModule } from '../core/jobs-dashboard-core.module';
import { AutoScoreService } from './auto-score.service';
import { JobRunScheduler } from './job-run.scheduler';
import { JobRunsController } from './job-runs.controller';
import { ManualPostingsService } from './manual-postings.service';
import { MatchPricingService } from './match-pricing.service';
import { MatchQueueService } from './match-queue.service';
import { MatchQueueSweeper } from './match-queue.sweeper';
import { MatchRunSettlementService } from './match-run-settlement.service';
import { MatchRunWorker } from './match-run.worker';
import { MatchRunsService } from './match-runs.service';
import { RunResultsWriter } from './run-results.writer';
import { ScoreSelectionResolver } from './score-selection.resolver';
import { SearchRunWorker } from './search-run.worker';
import { SearchRunsService } from './search-runs.service';

/**
 * Authenticated background run routes under `dashboard/jobs` (contract 3.3):
 * `search-runs`, `match-runs` (the per-user match queue),
 * `postings/:postingId/score` and `postings/manual`, with their in-process
 * workers, auto-score and the queue sweeper.
 */
@Module({
  imports: [JobsDashboardCoreModule, JobsSharedModule, DatabaseModule],
  controllers: [JobRunsController],
  providers: [
    JobRunScheduler,
    RunResultsWriter,
    MatchPricingService,
    ScoreSelectionResolver,
    MatchRunSettlementService,
    MatchRunWorker,
    MatchQueueService,
    MatchQueueSweeper,
    MatchRunsService,
    ManualPostingsService,
    AutoScoreService,
    SearchRunWorker,
    SearchRunsService,
  ],
  exports: [
    SearchRunsService,
    MatchRunsService,
    MatchQueueService,
    MatchRunSettlementService,
  ],
})
export class JobRunsModule {}
