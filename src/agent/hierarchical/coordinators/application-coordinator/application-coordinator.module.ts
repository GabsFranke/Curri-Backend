import { Module } from '@nestjs/common';
import { ApplicationCoordinatorService } from './application-coordinator.service';
import { JobAnalystModule } from '../../specialists/application-domain/job-analyst/job-analyst.module';
import { ContentTailorModule } from '../../specialists/application-domain/content-tailor/content-tailor.module';
import { CvAssemblerModule } from '../../specialists/application-domain/cv-assembler/cv-assembler.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

@Module({
  imports: [
    JobAnalystModule,
    ContentTailorModule,
    CvAssemblerModule,
    LlmProxyModule,
    TaskManagementModule,
    LoggerModule,
  ],
  providers: [ApplicationCoordinatorService],
  exports: [ApplicationCoordinatorService],
})
export class ApplicationCoordinatorModule {}
