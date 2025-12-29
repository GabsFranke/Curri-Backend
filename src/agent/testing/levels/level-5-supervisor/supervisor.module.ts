import { Module } from '@nestjs/common';
import { SupervisorTesterService } from './supervisor-tester.service';
import { SupervisorStateService } from './supervisor-state.service';
import { SupervisorController } from './supervisor.controller';
import { LlmProxyModule } from '../../../../llm-proxy/llm-proxy.module';
import { LoggerModule } from '../../../../logger/logger.module';
import { TaskManagementModule } from '../../../../task-management/task-management.module';

/**
 * Level 5: Supervisor Testing Module
 */
@Module({
  imports: [LlmProxyModule, LoggerModule, TaskManagementModule],
  controllers: [SupervisorController],
  providers: [SupervisorTesterService, SupervisorStateService],
  exports: [SupervisorTesterService, SupervisorStateService],
})
export class SupervisorModule {}
