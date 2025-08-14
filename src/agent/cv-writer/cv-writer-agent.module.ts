import { Module } from '@nestjs/common';
import { CvWriterAgentService } from './cv-writer-agent.service';
import { ChatModule } from 'src/chat/chat.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { CvModule } from 'src/cv/cv.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';
import { AgentStateDebuggerService } from '../services/agent-state-debugger.service';

@Module({
  imports: [ChatModule, LlmProxyModule, CvModule, ProfileDataModule],
  providers: [
    CvWriterAgentService,
    LangGraphCheckpointerService,
    AgentStateDebuggerService,
  ],
  exports: [
    CvWriterAgentService,
    LangGraphCheckpointerService,
    AgentStateDebuggerService,
  ],
})
export class CvWriterAgentModule {}
