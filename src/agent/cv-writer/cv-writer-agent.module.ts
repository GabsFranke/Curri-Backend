import { Module, forwardRef } from '@nestjs/common';
import { CvWriterAgentService } from './cv-writer-agent.service';
import { ChatModule } from 'src/chat/chat.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { CvModule } from 'src/cv/cv.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { LangGraphCheckpointerModule } from '../services/langgraph-checkpointer.module';
import { AgentStateDebuggerService } from '../services/agent-state-debugger.service';

@Module({
  imports: [
    forwardRef(() => ChatModule),
    LlmProxyModule,
    CvModule,
    ProfileDataModule,
    LangGraphCheckpointerModule,
  ],
  providers: [
    CvWriterAgentService,
    AgentStateDebuggerService,
  ],
  exports: [
    CvWriterAgentService,
    AgentStateDebuggerService,
  ],
})
export class CvWriterAgentModule {}
