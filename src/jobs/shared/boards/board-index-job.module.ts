import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '../../../database/database.module';
import { BackgroundLeaseService } from './background-lease.service';
import { BoardDiscoveryService } from './board-discovery.service';
import { BoardIndexJob } from './board-index.job';
import { BoardPostingsStore } from './board-postings.store';
import { BoardRefresher } from './board-refresher.service';
import { BoardRegistryService } from './board-registry.service';
import { BoardWriteQueue } from './board-write-queue';
import { CommonCrawlClient } from './common-crawl.client';
import { CurrencyRatesReader } from './currency-rates.reader';
import { AshbyReader } from './readers/ashby.reader';
import {
  BOARD_INDEX_CLIENTS,
  createBoardIndexClients,
} from './readers/board-index-clients';
import { GreenhouseReader } from './readers/greenhouse.reader';
import { LeverReader } from './readers/lever.reader';
import { SmartRecruitersReader } from './readers/smartrecruiters.reader';

/**
 * The board index job's own module (`src/board-index.main.ts`), apart
 * from the web service's: configuration (`.env` locally; variables set in
 * the shell win) and the database only. Never `JobsSharedModule`, whose
 * hooks start cron and timers, and no `LoggerModule`: each class logs
 * through its own `LoggerService`. Every provider injects only
 * `PrismaService` or another provider of this module; the readers use the
 * job's own HTTP clients ({@link createBoardIndexClients}), never the live
 * providers'.
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DatabaseModule],
  providers: [
    BackgroundLeaseService,
    BoardRegistryService,
    BoardDiscoveryService,
    { provide: BOARD_INDEX_CLIENTS, useFactory: createBoardIndexClients },
    GreenhouseReader,
    LeverReader,
    AshbyReader,
    SmartRecruitersReader,
    BoardPostingsStore,
    CurrencyRatesReader,
    BoardWriteQueue,
    BoardRefresher,
    CommonCrawlClient,
    BoardIndexJob,
  ],
})
export class BoardIndexJobModule {}
