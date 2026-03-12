import { Module, forwardRef } from '@nestjs/common';
import { ChatModule } from 'src/chat/chat.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';
import { AgentStreamingController } from './agent-streaming.controller';
import { AgentStreamingService } from './agent-streaming.service';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { DatabaseModule } from 'src/database/database.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ContentFactory } from '../services/content-factory.service';
import { PdfProcessingService } from 'src/common/services/pdf-processing.service';
import { BillingModule } from 'src/billing/billing.module';
import { AgentBillingService } from '../services/agent-billing.service';
import { AgentStateDebuggerService } from '../services/agent-state-debugger.service';
import { SummarizationAgentModule } from '../summarization/summarization-agent.module';
import { LangGraphCheckpointerModule } from '../services/langgraph-checkpointer.module';
import { CvModule } from 'src/cv/cv.module';
import { StorageModule } from 'src/storage/storage.module';
import { SupervisorAgentModule } from '../hierarchical/supervisor/supervisor-agent.module';
import { ApplicationCoordinatorModule } from '../hierarchical/coordinators/application-coordinator/application-coordinator.module';
import { ProfilingCoordinatorModule } from '../hierarchical/coordinators/profiling-coordinator/profiling-coordinator.module';
import { DesignCoordinatorModule } from '../hierarchical/coordinators/design-coordinator/design-coordinator.module';
import { JobAnalystModule } from '../hierarchical/specialists/application-domain/job-analyst/job-analyst.module';
import { ContentTailorModule } from '../hierarchical/specialists/application-domain/content-tailor/content-tailor.module';
import { CvAssemblerModule } from '../hierarchical/specialists/application-domain/cv-assembler/cv-assembler.module';
import { FactExtractorModule } from '../hierarchical/specialists/profile-domain/fact-extractor/fact-extractor.module';
import { ProfileCuratorModule } from '../hierarchical/specialists/profile-domain/profile-curator/profile-curator.module';
import { ProfileInterviewerModule } from '../hierarchical/specialists/profile-domain/profile-interviewer/profile-interviewer.module';
import { ProfileTailorModule } from '../hierarchical/specialists/profile-domain/profile-tailor/profile-tailor.module';
import { ProfileCoachModule } from '../hierarchical/specialists/profile-domain/profile-coach/profile-coach.module';
import { DesignDirectorModule } from '../hierarchical/specialists/design-domain/design-director/design-director.module';
import { TemplateEngineerModule } from '../hierarchical/specialists/design-domain/template-engineer/template-engineer.module';
import { AgentRegistryService } from '../services/agent-registry.service';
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
    TaskManagementModule,
    LlmProxyModule,
    forwardRef(() => SupervisorAgentModule),
    forwardRef(() => ApplicationCoordinatorModule),
    forwardRef(() => ProfilingCoordinatorModule),
    forwardRef(() => DesignCoordinatorModule),
    forwardRef(() => JobAnalystModule),
    forwardRef(() => ContentTailorModule),
    forwardRef(() => CvAssemblerModule),
    forwardRef(() => FactExtractorModule),
    forwardRef(() => ProfileCuratorModule),
    forwardRef(() => ProfileInterviewerModule),
    forwardRef(() => ProfileTailorModule),
    forwardRef(() => ProfileCoachModule),
    forwardRef(() => DesignDirectorModule),
    forwardRef(() => TemplateEngineerModule),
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
    AgentStateDebuggerService,
    AgentRegistryService,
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
