import { Module } from '@nestjs/common';
import { ProfilingCoordinatorService } from './profiling-coordinator.service';
import { ProfileSectionSpecialistModule } from '../../specialists/profile-section/profile-section-specialist.module';
import { ProfileImportSpecialistModule } from '../../specialists/profile-import/profile-import-specialist.module';
import { ProfileAnalysisSpecialistModule } from '../../specialists/profile-analysis/profile-analysis-specialist.module';
import { ProfileMetadataSpecialistModule } from '../../specialists/profile-metadata/profile-metadata-specialist.module';
import { DocumentMetadataSpecialistModule } from '../../specialists/document-metadata/document-metadata-specialist.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

@Module({
  imports: [
    ProfileMetadataSpecialistModule,
    ProfileSectionSpecialistModule,
    ProfileImportSpecialistModule,
    ProfileAnalysisSpecialistModule,
    DocumentMetadataSpecialistModule,
    LlmProxyModule,
    TaskManagementModule,
    LoggerModule,
  ],
  providers: [ProfilingCoordinatorService],
  exports: [ProfilingCoordinatorService],
})
export class ProfilingCoordinatorModule {}
