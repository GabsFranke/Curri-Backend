import { Module } from '@nestjs/common';
import { StyleStylistService } from './style-stylist.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { CvModule } from 'src/cv/cv.module';

@Module({
  imports: [LlmProxyModule, LoggerModule, CvModule],
  providers: [StyleStylistService],
  exports: [StyleStylistService],
})
export class StyleStylistModule {}
