import { Module } from '@nestjs/common';
import { LayoutEngineerService } from './layout-engineer.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { CvModule } from 'src/cv/cv.module';

@Module({
  imports: [LlmProxyModule, LoggerModule, CvModule],
  providers: [LayoutEngineerService],
  exports: [LayoutEngineerService],
})
export class LayoutEngineerModule {}
