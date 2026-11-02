import { Module } from '@nestjs/common';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { CvModule } from 'src/cv/cv.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';
import { DatabaseModule } from 'src/database/database.module';
import { StorageModule } from 'src/storage/storage.module';
import { JobsSharedModule } from 'src/jobs/shared/jobs-shared.module';
import { BillingModule } from 'src/billing/billing.module';
import { PdfProcessingService } from 'src/common/services/pdf-processing.service';
import { AgentServicesModule } from '../services/agent-services.module';
import { LangGraphCheckpointerModule } from '../services/langgraph-checkpointer.module';
import { AgentBillingService } from '../services/agent-billing.service';
import { TokenUsageExtractorService } from '../agent-streaming/services/token-usage-extractor.service';
import { AgentUsageBillingService } from './billing/agent-usage-billing';
import { CurriAgentService } from './curri-agent.service';
import { CurriResourcesService } from './curri-resources.service';
import { CurriRunService } from './run/curri-run.service';

/** Curri: the one Deep Agent that answers every chat. */
@Module({
  imports: [
    LlmProxyModule,
    LoggerModule,
    CvModule,
    ProfileDataModule,
    AgentServicesModule,
    TaskManagementModule,
    LangGraphCheckpointerModule,
    DatabaseModule,
    StorageModule,
    JobsSharedModule,
    BillingModule,
  ],
  providers: [
    CurriAgentService,
    CurriResourcesService,
    PdfProcessingService,
    AgentBillingService,
    TokenUsageExtractorService,
    AgentUsageBillingService,
    CurriRunService,
  ],
  exports: [CurriAgentService, CurriRunService, AgentUsageBillingService],
})
export class CurriModule {}
