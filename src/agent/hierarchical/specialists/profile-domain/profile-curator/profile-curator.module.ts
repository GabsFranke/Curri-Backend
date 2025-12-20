import { Module } from '@nestjs/common';
import { ProfileCuratorService } from './profile-curator.service';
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
  providers: [ProfileCuratorService],
  exports: [ProfileCuratorService],
})
export class ProfileCuratorModule {}
