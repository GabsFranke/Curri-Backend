import { Module } from '@nestjs/common';
import { ContentTailorService } from './content-tailor.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { ProfileDataModule } from 'src/profile-data/profile-data.module';
import { CvModule } from 'src/cv/cv.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

/**
 * ContentTailor Specialist Module
 *
 * Provides the ContentTailor specialist service for tailoring CV content
 * to match job requirements using storytelling and achievement framing.
 *
 * Requirements: 3.2, 11.2
 */
@Module({
  imports: [
    LlmProxyModule,
    LoggerModule,
    ProfileDataModule,
    CvModule,
    TaskManagementModule,
  ],
  providers: [ContentTailorService],
  exports: [ContentTailorService],
})
export class ContentTailorModule {}
