import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '../../../database/database.module';
import { BackgroundLeaseService } from './background-lease.service';
import { BoardDiscoveryService } from './board-discovery.service';
import { BoardIndexJob } from './board-index.job';
import { BoardRegistryService } from './board-registry.service';

/**
 * The board index job's own module (`src/board-index.main.ts`), apart
 * from the web service's: configuration (`.env` locally; variables set in
 * the shell win) and the database only. Never `JobsSharedModule`, whose
 * hooks start cron and timers, and no `LoggerModule`: each class logs
 * through its own `LoggerService`. Every provider injects only
 * `PrismaService` or another provider of this module.
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DatabaseModule],
  providers: [
    BackgroundLeaseService,
    BoardRegistryService,
    BoardDiscoveryService,
    BoardIndexJob,
  ],
})
export class BoardIndexJobModule {}
