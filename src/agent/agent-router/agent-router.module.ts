import { Module } from '@nestjs/common';
import { AgentRouterService } from './agent-router.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';

@Module({
  imports: [LlmProxyModule],
  providers: [AgentRouterService],
  exports: [AgentRouterService],
})
export class AgentRouterModule {}
