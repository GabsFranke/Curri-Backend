import { Module } from '@nestjs/common';
import { LlmProxyService } from './llm-proxy.service';
import { ConfigModule } from '@nestjs/config';

import { LoggerModule } from 'src/logger/logger.module';

@Module({
  imports: [ConfigModule, LoggerModule],
  providers: [LlmProxyService],
  exports: [LlmProxyService],
})
export class LlmProxyModule {}
