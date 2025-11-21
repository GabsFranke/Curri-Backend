import { Module } from '@nestjs/common';
import { CVContentSpecialistService } from './cv-content-specialist.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { CvModule } from 'src/cv/cv.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

@Module({
  imports: [LlmProxyModule, CvModule, ProfileDataModule, TaskManagementModule],
  providers: [CVContentSpecialistService],
  exports: [CVContentSpecialistService],
})
export class CVContentSpecialistModule {}
