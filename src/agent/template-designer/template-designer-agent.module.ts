import { Module, forwardRef } from '@nestjs/common';
import { TemplateDesignerAgentService } from './template-designer-agent.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { CvModule } from 'src/cv/cv.module';
import { ChatModule } from 'src/chat/chat.module';
import { LangGraphCheckpointerModule } from '../services/langgraph-checkpointer.module';

@Module({
  imports: [
    LlmProxyModule,
    CvModule,
    forwardRef(() => ChatModule),
    LangGraphCheckpointerModule,
  ],
  providers: [TemplateDesignerAgentService],
  exports: [TemplateDesignerAgentService],
})
export class TemplateDesignerAgentModule {}
