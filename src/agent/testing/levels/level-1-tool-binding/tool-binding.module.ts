import { Module } from '@nestjs/common';
import { ToolBindingTesterService } from './tool-binding-tester.service';
import { ToolBindingStateService } from './tool-binding-state.service';
import { ToolBindingController } from './tool-binding.controller';
import { LlmProxyModule } from '../../../../llm-proxy/llm-proxy.module';
import { CvModule } from '../../../../cv/cv.module';
import { ProfileDataModule } from '../../../../profile-data/profile-data.module';
import { TaskManagementModule } from '../../../../task-management/task-management.module';
import { LoggerModule } from '../../../../logger/logger.module';
import { AgentServicesModule } from '../../../services/agent-services.module';
import { ToolCollectorService } from '../../collectors/tool-collector.service';

@Module({
  imports: [
    LlmProxyModule,
    CvModule,
    ProfileDataModule,
    TaskManagementModule,
    LoggerModule,
    AgentServicesModule,
  ],
  controllers: [ToolBindingController],
  providers: [
    ToolBindingTesterService,
    ToolBindingStateService,
    ToolCollectorService,
  ],
  exports: [ToolBindingTesterService, ToolBindingStateService],
})
export class ToolBindingModule {}
