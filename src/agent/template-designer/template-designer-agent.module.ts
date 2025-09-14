import { Module } from '@nestjs/common';
import { TemplateDesignerAgentService } from './template-designer-agent.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { CvModule } from 'src/cv/cv.module';
import { ChatModule } from 'src/chat/chat.module';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';

@Module({
  imports: [LlmProxyModule, CvModule, ChatModule],
  providers: [TemplateDesignerAgentService, LangGraphCheckpointerService],
  exports: [TemplateDesignerAgentService],
})
export class TemplateDesignerAgentModule {}
