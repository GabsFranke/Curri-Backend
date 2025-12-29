import { Module } from '@nestjs/common';
import { CoordinatorTesterService } from './coordinator-tester.service';
import { CoordinatorStateService } from './coordinator-state.service';
import { CoordinatorController } from './coordinator.controller';
import { LlmProxyModule } from '../../../../llm-proxy/llm-proxy.module';
import { LoggerModule } from '../../../../logger/logger.module';
import { TaskManagementModule } from '../../../../task-management/task-management.module';

/**
 * Level 6: Coordinator Testing Module
 */
@Module({
  imports: [LlmProxyModule, LoggerModule, TaskManagementModule],
  controllers: [CoordinatorController],
  providers: [CoordinatorTesterService, CoordinatorStateService],
  exports: [CoordinatorTesterService, CoordinatorStateService],
})
export class CoordinatorModule {}
