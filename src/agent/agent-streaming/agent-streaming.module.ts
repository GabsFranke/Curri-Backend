import { Module } from '@nestjs/common';
import { ChatModule } from 'src/chat/chat.module';
import { CvWriterAgentModule } from '../cv-writer-agent/cv-writer-agent.module';
import { ProfileImportAgentModule } from '../profile-importer/profile-import-agent.module';
import { AgentRouterModule } from '../agent-router/agent-router.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';
import { AgentStreamingController } from './agent-streaming.controller';
import { AgentStreamingService } from './agent-streaming.service';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';

@Module({
  imports: [
    ChatModule,
    ProfileDataModule,
    // Import agent modules that the streaming service will need to call
    CvWriterAgentModule,
    ProfileImportAgentModule,
    AgentRouterModule,
    TaskManagementModule,
  ],
  controllers: [AgentStreamingController],
  providers: [AgentStreamingService],
  exports: [AgentStreamingService],
})
export class AgentStreamingModule {}
