import { Module } from '@nestjs/common';
import { SpecialistTesterService } from './specialist-tester.service';
import { SpecialistStateService } from './specialist-state.service';
import { SpecialistController } from './specialist.controller';
import { LlmProxyModule } from '../../../../llm-proxy/llm-proxy.module';
import { LoggerModule } from '../../../../logger/logger.module';

/**
 * Level 7: Specialist Testing Module
 */
@Module({
  imports: [LlmProxyModule, LoggerModule],
  controllers: [SpecialistController],
  providers: [SpecialistTesterService, SpecialistStateService],
  exports: [SpecialistTesterService, SpecialistStateService],
})
export class SpecialistModule {}
