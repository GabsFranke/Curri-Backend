import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PaddleService } from './paddle.service';
import { PaddleController } from './paddle.controller';
import { PaddleWebhookController } from './paddle.webhook.controller';
import { BillingModule } from '../billing/billing.module';
import { DatabaseModule } from '../database/database.module';
import { LoggerModule } from '../logger/logger.module';

@Module({
  imports: [ConfigModule, BillingModule, DatabaseModule, LoggerModule],
  controllers: [PaddleController, PaddleWebhookController],
  providers: [PaddleService],
  exports: [PaddleService],
})
export class PaddleIntegrationModule {}
