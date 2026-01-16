import { Module } from '@nestjs/common';
import { FactExtractorService } from './fact-extractor.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

@Module({
  imports: [
    LlmProxyModule,
    LoggerModule,
    ProfileDataModule,
    TaskManagementModule,
  ],
  providers: [FactExtractorService],
  exports: [FactExtractorService],
})
export class FactExtractorModule {}
