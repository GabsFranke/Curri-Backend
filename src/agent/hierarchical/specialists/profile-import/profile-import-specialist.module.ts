import { Module } from '@nestjs/common';
import { ProfileImportSpecialistService } from './profile-import-specialist.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';

@Module({
  imports: [LlmProxyModule, ProfileDataModule],
  providers: [ProfileImportSpecialistService],
  exports: [ProfileImportSpecialistService],
})
export class ProfileImportSpecialistModule {}
