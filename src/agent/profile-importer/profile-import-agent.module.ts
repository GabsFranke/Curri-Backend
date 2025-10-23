import { Module, forwardRef } from '@nestjs/common';
import { ProfileImportAgentService } from './profile-import-agent.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { ChatModule } from 'src/chat/chat.module';
import { LangGraphCheckpointerModule } from '../services/langgraph-checkpointer.module';

@Module({
  imports: [
    LlmProxyModule,
    ProfileDataModule,
    forwardRef(() => ChatModule),
    LangGraphCheckpointerModule,
  ],
  providers: [ProfileImportAgentService],
  exports: [ProfileImportAgentService],
})
export class ProfileImportAgentModule {}
