import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { SalaryOptionsService } from '../dashboard/feed/salary-options.service';
import { JobsSharedModule } from '../shared/jobs-shared.module';
import { JobBoardFeedService } from './job-board-feed.service';
import { JobBoardWhereResolver } from './job-board-where.resolver';
import { JobBoardController } from './job-board.controller';
import { PublicJobsController } from './public-jobs.controller';

/**
 * Unauthenticated job board routes: `jobs` (search and detail by source
 * id) and `job-board` (the board over the whole catalog). Exports the
 * board's feed, which the dashboard reads to bring the board's jobs into
 * a user's inbox.
 */
@Module({
  imports: [JobsSharedModule, DatabaseModule],
  controllers: [PublicJobsController, JobBoardController],
  providers: [JobBoardFeedService, JobBoardWhereResolver, SalaryOptionsService],
  exports: [JobBoardFeedService],
})
export class PublicJobsModule {}
