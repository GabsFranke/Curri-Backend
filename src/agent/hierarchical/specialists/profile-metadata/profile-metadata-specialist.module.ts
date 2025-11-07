import { Module } from '@nestjs/common';
import { ProfileMetadataSpecialistService } from './profile-metadata-specialist.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';

@Module({
  imports: [LlmProxyModule, LoggerModule],
  providers: [ProfileMetadataSpecialistService],
  exports: [ProfileMetadataSpecialistService],
})
export class ProfileMetadataSpecialistModule {}
