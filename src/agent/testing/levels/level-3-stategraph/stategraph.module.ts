import { Module } from '@nestjs/common';
import { StateGraphTesterService } from './stategraph-tester.service';
import { StateGraphStateService } from './stategraph-state.service';
import { StateGraphController } from './stategraph.controller';
import { LlmProxyModule } from '../../../../llm-proxy/llm-proxy.module';
import { LoggerModule } from '../../../../logger/logger.module';

@Module({
  imports: [LlmProxyModule, LoggerModule],
  controllers: [StateGraphController],
  providers: [
    StateGraphTesterService,
    StateGraphStateService,
  ],
  exports: [StateGraphTesterService, StateGraphStateService],
})
export class StateGraphModule {}
