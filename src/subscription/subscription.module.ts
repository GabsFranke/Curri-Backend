import { Module } from '@nestjs/common';
import { SubscriptionController } from './subscription.controller';
import { SubscriptionService } from './subscription.service';
import { DatabaseModule } from '../database/database.module';
import { PaddleIntegrationModule } from '../paddle-integration/paddle-integration.module';

@Module({
  imports: [DatabaseModule, PaddleIntegrationModule],
  controllers: [SubscriptionController],
  providers: [SubscriptionService],
  exports: [SubscriptionService],
})
export class SubscriptionModule {}
