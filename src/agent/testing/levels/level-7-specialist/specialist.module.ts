import { Module } from '@nestjs/common';
import { SpecialistTesterService } from './specialist-tester.service';
import { SpecialistStateService } from './specialist-state.service';
import { LlmProxyModule } from '../../../../llm-proxy/llm-proxy.module';
import { LoggerModule } from '../../../../logger/logger.module';

/**
 * Level 7: Specialist Testing Module
 */
@Module({
  imports: [LlmProxyModule, LoggerModule],
  providers: [SpecialistTesterService, SpecialistStateService],
  exports: [SpecialistTesterService, SpecialistStateService],
})
export class SpecialistModule {}
