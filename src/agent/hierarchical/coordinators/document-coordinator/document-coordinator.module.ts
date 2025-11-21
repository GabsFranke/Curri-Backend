import { Module } from '@nestjs/common';
import { DocumentCoordinatorService } from './document-coordinator.service';
import { CVContentSpecialistModule } from '../../specialists/cv-content/cv-content-specialist.module';
import { TemplateCompositionSpecialistModule } from '../../specialists/template-composition/template-composition-specialist.module';
import { CVReviewSpecialistModule } from '../../specialists/cv-review/cv-review-specialist.module';
import { DocumentMetadataSpecialistModule } from '../../specialists/document-metadata/document-metadata-specialist.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

@Module({
  imports: [
    CVContentSpecialistModule,
    TemplateCompositionSpecialistModule,
    CVReviewSpecialistModule,
    DocumentMetadataSpecialistModule,
    LlmProxyModule,
    TaskManagementModule,
    LoggerModule,
  ],
  providers: [DocumentCoordinatorService],
  exports: [DocumentCoordinatorService],
})
export class DocumentCoordinatorModule {}
