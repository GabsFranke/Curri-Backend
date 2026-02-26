import { Module, forwardRef } from '@nestjs/common';
import { SubscriptionController } from './subscription.controller';
import { SubscriptionService } from './subscription.service';
import { DatabaseModule } from '../database/database.module';
import { PaddleIntegrationModule } from '../paddle-integration/paddle-integration.module';
import { LemonSqueezyIntegrationModule } from '../lemon-squeezy-integration/lemon-squeezy-integration.module';

@Module({
  imports: [
    DatabaseModule,
    forwardRef(() => PaddleIntegrationModule),
    forwardRef(() => LemonSqueezyIntegrationModule),
  ],
  controllers: [SubscriptionController],
  providers: [SubscriptionService],
  exports: [SubscriptionService],
})
export class SubscriptionModule {}
