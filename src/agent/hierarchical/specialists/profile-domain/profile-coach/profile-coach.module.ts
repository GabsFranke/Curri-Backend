import { Module } from '@nestjs/common';
import { ProfileCoachService } from './profile-coach.service';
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
  providers: [ProfileCoachService],
  exports: [ProfileCoachService],
})
export class ProfileCoachModule {}
