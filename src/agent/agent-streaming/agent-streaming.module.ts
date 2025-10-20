import { Module } from '@nestjs/common';
import { ChatModule } from 'src/chat/chat.module';
import { CvWriterAgentModule } from '../cv-writer/cv-writer-agent.module';
import { ProfileImportAgentModule } from '../profile-importer/profile-import-agent.module';
import { ProfileBuilderAgentModule } from '../profile-builder/profile-builder-agent.module';
import { AgentRouterModule } from '../agent-router/agent-router.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';
import { AgentStreamingController } from './agent-streaming.controller';
import { AgentStreamingService } from './agent-streaming.service';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { DatabaseModule } from 'src/database/database.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ContentFactory } from '../services/content-factory.service';
import { PdfProcessingService } from 'src/common/services/pdf-processing.service';
import { TemplateDesignerAgentModule } from '../template-designer/template-designer-agent.module';
import { BillingModule } from 'src/billing/billing.module';
import { AgentBillingService } from '../services/agent-billing.service';

@Module({
  imports: [
    ChatModule,
    ProfileDataModule,
    DatabaseModule,
    CvWriterAgentModule,
    ProfileImportAgentModule,
    ProfileBuilderAgentModule,
    AgentRouterModule,
    TaskManagementModule,
    LlmProxyModule,
    TemplateDesignerAgentModule,
    BillingModule,
  ],
  controllers: [AgentStreamingController],
  providers: [
    AgentStreamingService,
    ContentFactory,
    PdfProcessingService,
    AgentBillingService,
  ],
  exports: [AgentStreamingService, AgentBillingService],
})
export class AgentStreamingModule {}
