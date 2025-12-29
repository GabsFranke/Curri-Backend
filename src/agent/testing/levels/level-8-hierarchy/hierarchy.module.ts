import { Module } from '@nestjs/common';
import { HierarchyTesterService } from './hierarchy-tester.service';
import { HierarchyStateService } from './hierarchy-state.service';
import { HierarchyController } from './hierarchy.controller';
import { LlmProxyModule } from '../../../../llm-proxy/llm-proxy.module';
import { LoggerModule } from '../../../../logger/logger.module';

/**
 * Module for Level 8: Full Hierarchy tests
 */
@Module({
  imports: [LlmProxyModule, LoggerModule],
  controllers: [HierarchyController],
  providers: [HierarchyTesterService, HierarchyStateService],
  exports: [HierarchyTesterService, HierarchyStateService],
})
export class HierarchyModule {}
