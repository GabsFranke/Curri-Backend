import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { DatabaseModule } from '../database/database.module';
import { LoggerModule } from '../logger/logger.module';
import { BillingModule } from '../billing/billing.module';
import { WelcomeBonusService } from './welcome-bonus.service';
import { LangGraphCheckpointerModule } from '../agent/services/langgraph-checkpointer.module';

@Module({
  imports: [
    DatabaseModule,
    LoggerModule,
    BillingModule,
    LangGraphCheckpointerModule,
  ],
  controllers: [UsersController],
  providers: [UsersService, WelcomeBonusService],
  exports: [UsersService, WelcomeBonusService],
})
export class UsersModule {}
