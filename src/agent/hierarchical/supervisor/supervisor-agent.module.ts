import { Module } from '@nestjs/common';
import { SupervisorAgentService } from './supervisor-agent.service';
import { DocumentCoordinatorModule } from '../coordinators/document-coordinator/document-coordinator.module';
import { ProfilingCoordinatorModule } from '../coordinators/profiling-coordinator/profiling-coordinator.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';

/**
 * Supervisor Agent Module
 *
 * Top-level orchestrator that analyzes user intent and delegates to coordinator agents.
 *
 * Dependencies:
 * - DocumentCoordinatorModule: Handles CV and template operations
 * - ProfilingCoordinatorModule: Handles profile operations
 * - LlmProxyModule: Provides LLM access for intent analysis
 * - LoggerModule: Provides logging capabilities
 */
@Module({
  imports: [
    DocumentCoordinatorModule,
    ProfilingCoordinatorModule,
    LlmProxyModule,
    LoggerModule,
  ],
  providers: [SupervisorAgentService],
  exports: [SupervisorAgentService],
})
export class SupervisorAgentModule {}
