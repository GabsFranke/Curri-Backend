import { Module } from '@nestjs/common';
import { WaitlistService } from './waitlist.service';
import { WaitlistController } from './waitlist.controller';
import { EmailService } from './email.service';
import { DatabaseModule } from '../database/database.module';
import { LoggerModule } from '../logger/logger.module';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [DatabaseModule, LoggerModule, ConfigModule],
  controllers: [WaitlistController],
  providers: [WaitlistService, EmailService],
  exports: [WaitlistService, EmailService],
})
export class WaitlistModule {}
