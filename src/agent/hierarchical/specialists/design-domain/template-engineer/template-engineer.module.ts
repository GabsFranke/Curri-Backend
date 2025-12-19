import { Module } from '@nestjs/common';
import { TemplateEngineerService } from './template-engineer.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { CvModule } from 'src/cv/cv.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

@Module({
  imports: [LlmProxyModule, LoggerModule, CvModule, TaskManagementModule],
  providers: [TemplateEngineerService],
  exports: [TemplateEngineerService],
})
export class TemplateEngineerModule {}
