import { Module } from '@nestjs/common';
import { ToolkitBindingTesterService } from './toolkit-binding-tester.service';
import { ToolkitBindingStateService } from './toolkit-binding-state.service';
import { ToolkitBindingController } from './toolkit-binding.controller';
import { ToolkitCollectorService } from '../../collectors/toolkit-collector.service';
import { LlmProxyModule } from '../../../../llm-proxy/llm-proxy.module';
import { LoggerModule } from '../../../../logger/logger.module';
import { CvModule } from '../../../../cv/cv.module';
import { ProfileDataModule } from '../../../../profile-data/profile-data.module';

@Module({
  imports: [LlmProxyModule, LoggerModule, CvModule, ProfileDataModule],
  controllers: [ToolkitBindingController],
  providers: [
    ToolkitBindingTesterService,
    ToolkitBindingStateService,
    ToolkitCollectorService,
  ],
  exports: [ToolkitBindingTesterService, ToolkitBindingStateService],
})
export class ToolkitBindingModule {}
