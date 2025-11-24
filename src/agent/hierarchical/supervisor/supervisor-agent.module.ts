import { Module } from '@nestjs/common';
import { SupervisorAgentService } from './supervisor-agent.service';
import { DocumentCoordinatorModule } from '../coordinators/application-coordinator/application-coordinator.module';
import { ProfilingCoordinatorModule } from '../coordinators/profiling-coordinator/profiling-coordinator.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { LangGraphCheckpointerModule } from '../../services/langgraph-checkpointer.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

/**
 * Supervisor Agent Module
 *
 * Top-level orchestrator that analyzes user intent and delegates to coordinator agents.
 *
 * Dependencies:
 * - DocumentCoordinatorModule: Handles CV and template operations
 * - ProfilingCoordinatorModule: Handles profile operations
 * - LlmProxyModule: Provides LLM access for intent analysis
 * - LangGraphCheckpointerModule: Provides checkpointer for conversation state persistence
 * - TaskManagementModule: Provides todo management capabilities
 * - LoggerModule: Provides logging capabilities
 */
@Module({
  imports: [
    DocumentCoordinatorModule,
    ProfilingCoordinatorModule,
    LlmProxyModule,
    LangGraphCheckpointerModule,
    TaskManagementModule,
    LoggerModule,
  ],
  providers: [SupervisorAgentService],
  exports: [SupervisorAgentService],
})
export class SupervisorAgentModule {}
