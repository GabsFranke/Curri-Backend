import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '../database/database.module';
import { BillingModule } from '../billing/billing.module';
import { SubscriptionModule } from '../subscription/subscription.module';
import { LoggerModule } from '../logger/logger.module';
import { LemonSqueezyService } from './lemon-squeezy.service';
import { LemonSqueezyWebhookController } from './lemon-squeezy.webhook.controller';
import lemonSqueezyConfig from '../config/lemon-squeezy.config';

@Module({
  imports: [
    ConfigModule.forFeature(lemonSqueezyConfig),
    DatabaseModule,
    forwardRef(() => BillingModule),
    forwardRef(() => SubscriptionModule),
    LoggerModule,
  ],
  controllers: [LemonSqueezyWebhookController],
  providers: [LemonSqueezyService],
  exports: [LemonSqueezyService],
})
export class LemonSqueezyIntegrationModule {}
