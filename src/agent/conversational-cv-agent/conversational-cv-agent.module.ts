import { Module } from '@nestjs/common';
import { ConversationalCvAgentService } from './conversational-cv-agent.service';
import { ChatModule } from 'src/chat/chat.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { CvModule } from 'src/cv/cv.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';

@Module({
  imports: [ChatModule, LlmProxyModule, CvModule, ProfileDataModule],
  providers: [ConversationalCvAgentService, LangGraphCheckpointerService],
  exports: [ConversationalCvAgentService, LangGraphCheckpointerService],
})
export class ConversationalCvAgentModule {}
