import { Module } from '@nestjs/common';
import { CheckpointerTesterService } from './checkpointer-tester.service';
import { CheckpointerStateService } from './checkpointer-state.service';
import { CheckpointerController } from './checkpointer.controller';
import { LlmProxyModule } from '../../../../llm-proxy/llm-proxy.module';
import { LoggerModule } from '../../../../logger/logger.module';

/**
 * Level 4: Checkpointer Testing Module
 */
@Module({
  imports: [LlmProxyModule, LoggerModule],
  controllers: [CheckpointerController],
  providers: [CheckpointerTesterService, CheckpointerStateService],
  exports: [CheckpointerTesterService, CheckpointerStateService],
})
export class CheckpointerModule {}
