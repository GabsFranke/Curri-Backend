import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { ConfigModule } from '@nestjs/config';
import { ChatModule } from '../../chat/chat.module';
import { LlmProxyModule } from '../../llm-proxy/llm-proxy.module';
import { ProfileImportAgentController } from './profile-import-agent.controller';
import { ProfileImportAgentService } from './profile-import-agent.service';

@Module({
  imports: [
    ChatModule,
    LlmProxyModule,
    ConfigModule,
    MulterModule.register({
      limits: {
        fileSize: 2 * 1024 * 1024, // 2MB
      },
    }),
  ],
  controllers: [ProfileImportAgentController],
  providers: [ProfileImportAgentService],
  exports: [ProfileImportAgentService],
})
export class ProfileImportAgentModule {}
