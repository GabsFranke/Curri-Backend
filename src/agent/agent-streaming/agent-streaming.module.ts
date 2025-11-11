import { Module, forwardRef } from '@nestjs/common';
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
import { SummarizationAgentModule } from '../summarization/summarization-agent.module';
import { LangGraphCheckpointerModule } from '../services/langgraph-checkpointer.module';
import { CvModule } from 'src/cv/cv.module';
import { StorageModule } from 'src/storage/storage.module';
import { SupervisorAgentModule } from '../hierarchical/supervisor/supervisor-agent.module';
import {
  MessageFactoryService,
  TokenUsageExtractorService,
  HierarchicalTrackingService,
  GraphStreamHandlerService,
  ExecutorStreamHandlerService,
  FileAttachmentHandlerService,
  CvThumbnailTriggerService,
} from './services';

@Module({
  imports: [
    forwardRef(() => ChatModule),
    ProfileDataModule,
    DatabaseModule,
    forwardRef(() => CvWriterAgentModule),
    forwardRef(() => ProfileImportAgentModule),
    forwardRef(() => ProfileBuilderAgentModule),
    AgentRouterModule,
    TaskManagementModule,
    LlmProxyModule,
    forwardRef(() => TemplateDesignerAgentModule),
    forwardRef(() => SupervisorAgentModule),
    BillingModule,
    forwardRef(() => SummarizationAgentModule),
    LangGraphCheckpointerModule,
    forwardRef(() => CvModule),
    StorageModule,
  ],
  controllers: [AgentStreamingController],
  providers: [
    AgentStreamingService,
    ContentFactory,
    PdfProcessingService,
    AgentBillingService,
    MessageFactoryService,
    TokenUsageExtractorService,
    HierarchicalTrackingService,
    GraphStreamHandlerService,
    ExecutorStreamHandlerService,
    FileAttachmentHandlerService,
    CvThumbnailTriggerService,
  ],
  exports: [AgentStreamingService, AgentBillingService],
})
export class AgentStreamingModule {}
