import { Module } from '@nestjs/common';
import { WaitlistService } from './waitlist.service';
import { WaitlistController } from './waitlist.controller';
import { EmailModule } from '../email/email.module';
import { DatabaseModule } from '../database/database.module';
import { LoggerModule } from '../logger/logger.module';
import { ConfigModule } from '@nestjs/config';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [
    DatabaseModule,
    LoggerModule,
    ConfigModule,
    EmailModule,
    BillingModule,
  ],
  controllers: [WaitlistController],
  providers: [WaitlistService],
  exports: [WaitlistService],
})
export class WaitlistModule {}
