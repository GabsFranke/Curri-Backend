import { Module } from '@nestjs/common';
import { CvAssemblerService } from './cv-assembler.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { CvModule } from 'src/cv/cv.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { AgentServicesModule } from 'src/agent/services/agent-services.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

/**
 * CvAssembler Specialist Module
 *
 * Provides the CvAssembler specialist service for creating and managing
 * CV records, template linking, and CV assembly.
 *
 * Requirements: 3.3, 11.2
 */
@Module({
  imports: [
    LlmProxyModule,
    LoggerModule,
    CvModule,
    ProfileDataModule,
    AgentServicesModule,
    TaskManagementModule,
  ],
  providers: [CvAssemblerService],
  exports: [CvAssemblerService],
})
export class CvAssemblerModule {}
