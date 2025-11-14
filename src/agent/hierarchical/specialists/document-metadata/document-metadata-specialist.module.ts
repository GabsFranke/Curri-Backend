import { Module } from '@nestjs/common';
import { DocumentMetadataSpecialistService } from './document-metadata-specialist.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';

@Module({
  imports: [LlmProxyModule, LoggerModule],
  providers: [DocumentMetadataSpecialistService],
  exports: [DocumentMetadataSpecialistService],
})
export class DocumentMetadataSpecialistModule {}
