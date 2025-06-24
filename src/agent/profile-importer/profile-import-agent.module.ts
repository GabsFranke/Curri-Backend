import { Module } from '@nestjs/common';
import { ProfileImportAgentController } from './profile-import-agent.controller';
import { ProfileImportAgentService } from './profile-import-agent.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { ChatModule } from 'src/chat/chat.module';

@Module({
  imports: [LlmProxyModule, ProfileDataModule, ChatModule],
  controllers: [ProfileImportAgentController],
  providers: [ProfileImportAgentService],
  exports: [ProfileImportAgentService],
})
export class ProfileImportAgentModule {}
