import { Module } from '@nestjs/common';
import { LlmProxyService } from './llm-proxy.service';
import { NotificationService } from './notification.service';
import { UsageStatsService } from './usage-stats.service';
import { LlmProxyController } from './llm-proxy.controller';
import { ConfigModule } from '@nestjs/config';

import { LoggerModule } from 'src/logger/logger.module';
import { EmailModule } from 'src/email/email.module';
import { DatabaseModule } from 'src/database/database.module';

@Module({
  imports: [ConfigModule, LoggerModule, EmailModule, DatabaseModule],
  controllers: [LlmProxyController],
  providers: [LlmProxyService, NotificationService, UsageStatsService],
  exports: [LlmProxyService, NotificationService, UsageStatsService],
})
export class LlmProxyModule {}
