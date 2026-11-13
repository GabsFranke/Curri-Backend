import { Module, forwardRef } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { DatabaseModule } from '../database/database.module';
import { AgentStreamingModule } from 'src/agent/agent-streaming/agent-streaming.module';
import { LoggerModule } from 'src/logger/logger.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

@Module({
  imports: [
    DatabaseModule,
    LoggerModule,
    forwardRef(() => AgentStreamingModule),
    TaskManagementModule,
  ],
  controllers: [ChatController],
  providers: [ChatService],
  exports: [ChatService],
})
export class ChatModule {}
