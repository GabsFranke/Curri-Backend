import { Module } from '@nestjs/common';
import { LlmProxyService } from './llm-proxy.service';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [ConfigModule],
  providers: [LlmProxyService],
  exports: [LlmProxyService],
})
export class LlmProxyModule {}
