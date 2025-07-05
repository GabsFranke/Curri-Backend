import { Module } from '@nestjs/common';
import { ProfileImportAgentService } from './profile-import-agent.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { ChatModule } from 'src/chat/chat.module';

@Module({
  imports: [LlmProxyModule, ProfileDataModule, ChatModule],
  providers: [ProfileImportAgentService],
  exports: [ProfileImportAgentService],
})
export class ProfileImportAgentModule {}
