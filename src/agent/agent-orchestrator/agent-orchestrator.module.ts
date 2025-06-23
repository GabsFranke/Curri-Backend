import { Module } from '@nestjs/common';
import { AgentOrchestratorService } from './agent-orchestrator.service';
import { AgentOrchestratorController } from './agent-orchestrator.controller';
import { ChatModule } from '../../chat/chat.module';
import { LlmProxyModule } from '../../llm-proxy/llm-proxy.module';
import { CvWriterAgentModule } from '../cv-writer-agent/cv-writer-agent.module'; // To use CvWriterAgentService in a tool
import { ProfileImportAgentModule } from '../profile-importer/profile-import-agent.module';

@Module({
  imports: [
    ChatModule,
    LlmProxyModule,
    CvWriterAgentModule, // Import if InvokeCvWriterAgentTool needs CvWriterAgentService
    ProfileImportAgentModule,
  ],
  controllers: [AgentOrchestratorController],
  providers: [AgentOrchestratorService],
  exports: [AgentOrchestratorService],
})
export class AgentOrchestratorModule {}
