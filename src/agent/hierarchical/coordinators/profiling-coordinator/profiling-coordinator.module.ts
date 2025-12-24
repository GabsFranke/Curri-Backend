import { Module } from '@nestjs/common';
import { ProfilingCoordinatorService } from './profiling-coordinator.service';
import { ProfileInterviewerModule } from '../../specialists/profile-domain/profile-interviewer/profile-interviewer.module';
import { FactExtractorModule } from '../../specialists/profile-domain/fact-extractor/fact-extractor.module';
import { ProfileTailorModule } from '../../specialists/profile-domain/profile-tailor/profile-tailor.module';
import { ProfileCoachModule } from '../../specialists/profile-domain/profile-coach/profile-coach.module';
import { ProfileCuratorModule } from '../../specialists/profile-domain/profile-curator/profile-curator.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

@Module({
  imports: [
    ProfileInterviewerModule,
    FactExtractorModule,
    ProfileTailorModule,
    ProfileCoachModule,
    ProfileCuratorModule,
    LlmProxyModule,
    TaskManagementModule,
    LoggerModule,
  ],
  providers: [ProfilingCoordinatorService],
  exports: [ProfilingCoordinatorService],
})
export class ProfilingCoordinatorModule {}
