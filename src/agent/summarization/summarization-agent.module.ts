import { Module, forwardRef } from '@nestjs/common';
import { SummarizationAgentService } from './summarization-agent.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { ChatModule } from 'src/chat/chat.module';
import { LoggerModule } from 'src/logger/logger.module';
import { ModelsConfigModule } from 'src/models-config/models-config.module';

@Module({
  imports: [
    LlmProxyModule,
    forwardRef(() => ChatModule),
    LoggerModule,
    ModelsConfigModule,
  ],
  providers: [SummarizationAgentService],
  exports: [SummarizationAgentService],
})
export class SummarizationAgentModule {}
