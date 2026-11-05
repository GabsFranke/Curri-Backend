import { Module, forwardRef } from '@nestjs/common';
import { ChatModule } from 'src/chat/chat.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';
import { AgentStreamingController } from './agent-streaming.controller';
import { AgentStreamController } from './agent-stream.controller';
import { AgentStreamingService } from './agent-streaming.service';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { DatabaseModule } from 'src/database/database.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ContentFactory } from '../services/content-factory.service';
import { PdfProcessingService } from 'src/common/services/pdf-processing.service';
import { BillingModule } from 'src/billing/billing.module';
import { AgentBillingService } from '../services/agent-billing.service';
import { SummarizationAgentModule } from '../summarization/summarization-agent.module';
import { LangGraphCheckpointerModule } from '../services/langgraph-checkpointer.module';
import { CvModule } from 'src/cv/cv.module';
import { StorageModule } from 'src/storage/storage.module';
import { CurriModule } from '../curri/curri.module';
import { CurriStreamService } from '../curri/stream/curri-stream.service';
import {
  MessageFactoryService,
  TokenUsageExtractorService,
  FileAttachmentHandlerService,
  CvThumbnailTriggerService,
} from './services';

@Module({
  imports: [
    forwardRef(() => ChatModule),
    ProfileDataModule,
    DatabaseModule,
    TaskManagementModule,
    LlmProxyModule,
    BillingModule,
    forwardRef(() => SummarizationAgentModule),
    LangGraphCheckpointerModule,
    forwardRef(() => CvModule),
    StorageModule,
    CurriModule,
  ],
  controllers: [AgentStreamingController, AgentStreamController],
  providers: [
    AgentStreamingService,
    ContentFactory,
    PdfProcessingService,
    AgentBillingService,
    MessageFactoryService,
    TokenUsageExtractorService,
    FileAttachmentHandlerService,
    CvThumbnailTriggerService,
    CurriStreamService,
  ],
  exports: [AgentStreamingService, AgentBillingService],
})
export class AgentStreamingModule {}
