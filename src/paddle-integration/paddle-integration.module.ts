import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PaddleService } from './paddle.service';
import { PaddleWebhookController } from './paddle.webhook.controller';
import { BillingModule } from '../billing/billing.module';
import { DatabaseModule } from '../database/database.module';
import { LoggerModule } from '../logger/logger.module';
import { SubscriptionModule } from '../subscription/subscription.module';

@Module({
  imports: [
    ConfigModule,
    forwardRef(() => BillingModule),
    forwardRef(() => SubscriptionModule),
    DatabaseModule,
    LoggerModule,
  ],
  controllers: [PaddleWebhookController],
  providers: [PaddleService],
  exports: [PaddleService],
})
export class PaddleIntegrationModule {}
