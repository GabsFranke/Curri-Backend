import { Module } from '@nestjs/common';
import { CvWriterAgentService } from './cv-writer-agent.service';
import { CvWriterAgentController } from './cv-writer-agent.controller';
import { ChatModule } from '../../chat/chat.module';
import { LlmProxyModule } from '../../llm-proxy/llm-proxy.module';
import { CvModule } from '../../cv/cv.module';
import { ProfileDataModule } from '../../profile-data/profile-data.module'; // Assuming this module exists or will be created

@Module({
  imports: [ChatModule, LlmProxyModule, CvModule, ProfileDataModule],
  controllers: [CvWriterAgentController],
  providers: [CvWriterAgentService],
  exports: [CvWriterAgentService],
})
export class CvWriterAgentModule {}
