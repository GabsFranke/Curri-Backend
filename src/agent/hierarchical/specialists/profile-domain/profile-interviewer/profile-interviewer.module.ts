import { Module } from '@nestjs/common';
import { ProfileInterviewerService } from './profile-interviewer.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';

@Module({
  imports: [LlmProxyModule, LoggerModule],
  providers: [ProfileInterviewerService],
  exports: [ProfileInterviewerService],
})
export class ProfileInterviewerModule {}
