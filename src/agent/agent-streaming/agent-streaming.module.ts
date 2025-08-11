import { Module } from '@nestjs/common';
import { ChatModule } from 'src/chat/chat.module';
import { ConversationalCvAgentModule } from '../conversational-cv-agent/conversational-cv-agent.module';
import { ProfileImportAgentModule } from '../profile-importer/profile-import-agent.module';
import { AgentRouterModule } from '../agent-router/agent-router.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';
import { AgentStreamingController } from './agent-streaming.controller';
import { AgentStreamingService } from './agent-streaming.service';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { DatabaseModule } from 'src/database/database.module';
import { StateManagementService } from '../services/state-management.service';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';

@Module({
  imports: [
    ChatModule,
    ProfileDataModule,
    DatabaseModule,
    ConversationalCvAgentModule,
    ProfileImportAgentModule,
    AgentRouterModule,
    TaskManagementModule,
  ],
  controllers: [AgentStreamingController],
  providers: [AgentStreamingService],
  exports: [AgentStreamingService],
})
export class AgentStreamingModule {}
