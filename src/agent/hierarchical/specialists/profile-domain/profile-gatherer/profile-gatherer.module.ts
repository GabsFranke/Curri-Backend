import { Module } from '@nestjs/common';
import { ProfileGathererService } from './profile-gatherer.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

@Module({
  imports: [LlmProxyModule, LoggerModule, TaskManagementModule],
  providers: [ProfileGathererService],
  exports: [ProfileGathererService],
})
export class ProfileGathererModule {}
