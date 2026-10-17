import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '../../../database/database.module';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { JobCacheService } from '../cache/job-cache.service';
import { JobsMaintenanceService } from '../cache/jobs-maintenance.service';
import { ExchangeRatesService } from '../currency/exchange-rates.service';
import { JobPostingsService } from '../postings/job-postings.service';
import { ProviderQueryLogService } from '../postings/provider-query-log.service';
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
 * The web service's daily jobs cleanup, which each run of the job ends
 * with ({@link BoardIndexJob}). Its parts are built by hand rather than
 * provided, so Nest calls none of their hooks, and the service itself has
 * none: its 03:15 cron is `JobsMaintenanceCron`, which only the web
 * service has. The postings store gets an `ExchangeRatesService` that is
 * never bootstrapped (no timer, no rates fetched): the cleanup only
 * deletes, and converts no salary.
 */
export function createJobsMaintenance(
  prisma: PrismaService,
): JobsMaintenanceService {
  return new JobsMaintenanceService(
    new JobCacheService(prisma, new LoggerService(JobCacheService.name)),
    new ProviderQueryLogService(prisma),
    new JobPostingsService(
      prisma,
      new LoggerService(JobPostingsService.name),
      new ExchangeRatesService(
        prisma,
        new LoggerService(ExchangeRatesService.name),
      ),
    ),
    new LoggerService(JobsMaintenanceService.name),
  );
}

/**
 * The board index job's own module (`src/board-index.main.ts`), apart
 * from the web service's: configuration (`.env` locally; variables set in
 * the shell win) and the database only. Never `JobsSharedModule`, whose
 * hooks start cron and timers, and no `LoggerModule`: each class logs
 * through its own `LoggerService`. Every provider injects only
 * `PrismaService` or another provider of this module; the readers use the
 * job's own HTTP clients ({@link createBoardIndexClients}), never the live
 * providers', and the daily cleanup is built by hand
 * ({@link createJobsMaintenance}).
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
    {
      provide: JobsMaintenanceService,
      useFactory: createJobsMaintenance,
      inject: [PrismaService],
    },
    BoardIndexJob,
  ],
})
export class BoardIndexJobModule {}
