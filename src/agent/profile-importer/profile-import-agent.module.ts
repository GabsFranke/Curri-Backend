import { Module } from '@nestjs/common';
import { ProfileImportAgentService } from './profile-import-agent.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { ChatModule } from 'src/chat/chat.module';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';

@Module({
  imports: [LlmProxyModule, ProfileDataModule, ChatModule],
  providers: [ProfileImportAgentService, LangGraphCheckpointerService],
  exports: [ProfileImportAgentService],
})
export class ProfileImportAgentModule {}
