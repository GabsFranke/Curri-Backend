import { Module } from '@nestjs/common';
import { DesignDirectorService } from './design-director.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { CvModule } from 'src/cv/cv.module';

@Module({
  imports: [LlmProxyModule, LoggerModule, CvModule],
  providers: [DesignDirectorService],
  exports: [DesignDirectorService],
})
export class DesignDirectorModule {}
