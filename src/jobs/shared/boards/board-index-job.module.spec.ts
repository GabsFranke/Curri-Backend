import { Test } from '@nestjs/testing';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerModule } from '../../../logger/logger.module';
import { LoggerService } from '../../../logger/logger.service';
import { ExchangeRatesService } from '../currency/exchange-rates.service';
import { JobsSharedModule } from '../jobs-shared.module';
import { BackgroundLeaseService } from './background-lease.service';
import { BoardDiscoveryService } from './board-discovery.service';
import { BoardIndexJob } from './board-index.job';
import { BoardIndexJobModule } from './board-index-job.module';
import { BoardPostingsStore } from './board-postings.store';
import { BoardRefresher } from './board-refresher.service';
import { BoardRegistryService } from './board-registry.service';
import { BoardWriteQueue } from './board-write-queue';
import { CommonCrawlClient } from './common-crawl.client';
import { CurrencyRatesReader } from './currency-rates.reader';
import { AshbyReader } from './readers/ashby.reader';
import { GreenhouseReader } from './readers/greenhouse.reader';
import { LeverReader } from './readers/lever.reader';
import { SmartRecruitersReader } from './readers/smartrecruiters.reader';

describe('BoardIndexJobModule', () => {
  it('resolves every provider with only a mocked PrismaService', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [BoardIndexJobModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    expect(moduleRef.get(BoardIndexJob)).toBeInstanceOf(BoardIndexJob);
    expect(moduleRef.get(BackgroundLeaseService)).toBeInstanceOf(
      BackgroundLeaseService,
    );
    expect(moduleRef.get(BoardRegistryService)).toBeInstanceOf(
      BoardRegistryService,
    );
    expect(moduleRef.get(BoardDiscoveryService)).toBeInstanceOf(
      BoardDiscoveryService,
    );
    for (const token of [
      GreenhouseReader,
      LeverReader,
      AshbyReader,
      SmartRecruitersReader,
      BoardPostingsStore,
      CurrencyRatesReader,
      BoardWriteQueue,
      BoardRefresher,
      CommonCrawlClient,
    ]) {
      expect(moduleRef.get(token)).toBeInstanceOf(token);
    }
    // Nothing of the web service is there.
    for (const token of [LoggerService, ExchangeRatesService]) {
      expect(() => moduleRef.get(token, { strict: false })).toThrow();
    }
    await moduleRef.close();
  });

  it('imports neither JobsSharedModule nor LoggerModule', () => {
    const imports = Reflect.getMetadata(
      'imports',
      BoardIndexJobModule,
    ) as unknown[];
    expect(imports).not.toContain(JobsSharedModule);
    expect(imports).not.toContain(LoggerModule);
  });
});
