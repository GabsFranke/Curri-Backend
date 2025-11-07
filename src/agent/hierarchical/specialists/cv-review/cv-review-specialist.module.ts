import { Module } from '@nestjs/common';
import { CVReviewSpecialistService } from './cv-review-specialist.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { CvModule } from 'src/cv/cv.module';

@Module({
  imports: [LlmProxyModule, LoggerModule, CvModule],
  providers: [CVReviewSpecialistService],
  exports: [CVReviewSpecialistService],
})
export class CVReviewSpecialistModule {}
