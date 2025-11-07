import { Module } from '@nestjs/common';
import { ProfileSectionSpecialistService } from './profile-section-specialist.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';

@Module({
  imports: [LlmProxyModule, ProfileDataModule],
  providers: [ProfileSectionSpecialistService],
  exports: [ProfileSectionSpecialistService],
})
export class ProfileSectionSpecialistModule {}
