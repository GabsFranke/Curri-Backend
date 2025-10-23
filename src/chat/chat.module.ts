import { Module, forwardRef } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { DatabaseModule } from '../database/database.module';
import { AgentStreamingModule } from 'src/agent/agent-streaming/agent-streaming.module';
import { LoggerModule } from 'src/logger/logger.module';
import { LangGraphCheckpointerModule } from 'src/agent/services/langgraph-checkpointer.module';

@Module({
  imports: [
    DatabaseModule,
    LoggerModule,
    forwardRef(() => AgentStreamingModule),
    LangGraphCheckpointerModule,
  ],
  controllers: [ChatController],
  providers: [ChatService],
  exports: [ChatService],
})
export class ChatModule {}
