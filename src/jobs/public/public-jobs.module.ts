import { Module } from '@nestjs/common';
import { JobsSharedModule } from '../shared/jobs-shared.module';
import { PublicJobsController } from './public-jobs.controller';

/** Unauthenticated job board routes under `jobs`. */
@Module({
  imports: [JobsSharedModule],
  controllers: [PublicJobsController],
})
export class PublicJobsModule {}
