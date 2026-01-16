import { Module } from '@nestjs/common';
import { JobAnalystService } from './job-analyst.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

/**
 * JobAnalyst Specialist Module
 *
 * Provides the JobAnalyst specialist service for analyzing job descriptions
 * and creating tailoring strategies.
 *
 * Requirements: 3.1, 11.2
 */
@Module({
  imports: [LlmProxyModule, LoggerModule, TaskManagementModule],
  providers: [JobAnalystService],
  exports: [JobAnalystService],
})
export class JobAnalystModule {}
