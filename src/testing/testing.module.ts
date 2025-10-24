import { Module } from '@nestjs/common';
import { TestingController } from './testing.controller';
import { ChatModule } from '../chat/chat.module';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { AgentStreamingModule } from '../agent/agent-streaming/agent-streaming.module';
import { LangGraphCheckpointerModule } from '../agent/services/langgraph-checkpointer.module';

import { PrismaService } from '../database/prisma.service';

@Module({
  imports: [
    ChatModule,
    ConfigModule,
    AuthModule,
    AgentStreamingModule,
    LangGraphCheckpointerModule,
  ],
  controllers: [TestingController],
  providers: [PrismaService],
})
export class TestingModule {}
