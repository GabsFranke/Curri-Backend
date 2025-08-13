import { Module } from '@nestjs/common';
import { ProfileBuilderAgentService } from './profile-builder-agent.service';
import { ChatModule } from 'src/chat/chat.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';
import { AgentStateDebuggerService } from '../services/agent-state-debugger.service';

@Module({
  imports: [ChatModule, LlmProxyModule, ProfileDataModule],
  providers: [
    ProfileBuilderAgentService,
    LangGraphCheckpointerService,
    AgentStateDebuggerService,
  ],
  exports: [
    ProfileBuilderAgentService,
    LangGraphCheckpointerService,
    AgentStateDebuggerService,
  ],
})
export class ProfileBuilderAgentModule {}
