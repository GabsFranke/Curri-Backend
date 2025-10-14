import { Module } from '@nestjs/common';
import { AgentRouterService } from './agent-router.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { TemplateDesignerAgentModule } from '../template-designer/template-designer-agent.module';

@Module({
  imports: [LlmProxyModule, TemplateDesignerAgentModule],
  providers: [AgentRouterService],
  exports: [AgentRouterService],
})
export class AgentRouterModule {}
