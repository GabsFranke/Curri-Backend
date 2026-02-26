import { Module, forwardRef } from '@nestjs/common';
import { BillingService } from './billing.service';
import { BillingController } from './billing.controller';
import { DatabaseModule } from '../database/database.module';
import { LoggerModule } from '../logger/logger.module';
import { PaddleIntegrationModule } from '../paddle-integration/paddle-integration.module';
import { LemonSqueezyIntegrationModule } from '../lemon-squeezy-integration/lemon-squeezy-integration.module';

@Module({
  imports: [
    DatabaseModule,
    LoggerModule,
    forwardRef(() => PaddleIntegrationModule),
    forwardRef(() => LemonSqueezyIntegrationModule),
  ],
  controllers: [BillingController],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}
