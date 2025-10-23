import { Module, forwardRef } from '@nestjs/common';
import { ProfileBuilderAgentService } from './profile-builder-agent.service';
import { ChatModule } from 'src/chat/chat.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { LangGraphCheckpointerModule } from '../services/langgraph-checkpointer.module';
import { AgentStateDebuggerService } from '../services/agent-state-debugger.service';

@Module({
  imports: [
    forwardRef(() => ChatModule),
    LlmProxyModule,
    ProfileDataModule,
    LangGraphCheckpointerModule,
  ],
  providers: [
    ProfileBuilderAgentService,
    AgentStateDebuggerService,
  ],
  exports: [
    ProfileBuilderAgentService,
    AgentStateDebuggerService,
  ],
})
export class ProfileBuilderAgentModule {}
