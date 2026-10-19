import { HttpException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { LoggerService } from '../../logger/logger.service';
import type { JobSearchService } from '../shared/services/job-search.service';
import {
  BOARD_STATS_TTL_MS,
  JobBoardStatsService,
} from './job-board-stats.service';

const NOW = new Date('2026-10-19T10:00:00.000Z');

/** A promise and its resolve/reject, for counts held open. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('JobBoardStatsService', () => {
  let companyRows: Array<{ company: string; jobs: number }>;
  let prisma: {
    $queryRaw: jest.Mock;
    boardIndexSite: { findMany: jest.Mock };
  };
  let logger: { error: jest.Mock };
  let service: JobBoardStatsService;

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    companyRows = [
      { company: 'Acme, Inc.', jobs: 3 },
      { company: 'ACME', jobs: 2 },
      { company: 'Globex', jobs: 4 },
      { company: 'Confidential', jobs: 5 },
      { company: 'Unknown Company', jobs: 1 },
    ];
    prisma = {
      $queryRaw: jest.fn(() => Promise.resolve(companyRows)),
      boardIndexSite: {
        findMany: jest.fn(() =>
          Promise.resolve([
            { last_run_at: new Date('2026-10-16T20:25:00.000Z') },
            { last_run_at: new Date('2026-10-15T20:07:00.000Z') },
          ]),
        ),
      },
    };
    logger = { error: jest.fn() };
    service = new JobBoardStatsService(
      prisma as unknown as PrismaService,
      {
        getPublicBoardSources: jest.fn(() => ['ashby', 'lever']),
      } as unknown as JobSearchService,
      logger as unknown as LoggerService,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('sums the visible jobs and counts their companies by stack key, with the oldest warm site run', async () => {
    await expect(service.stats()).resolves.toEqual({
      jobs: 15,
      // "Acme, Inc." and "ACME" are one company; placeholders are none.
      companies: 2,
      checkedAt: '2026-10-15T20:07:00.000Z',
      computedAt: NOW.toISOString(),
    });

    const sql = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    const text = sql.text.replace(/\s+/g, ' ');
    expect(text).toContain('GROUP BY p.company');
    expect(text).toContain('WHERE p.source = ANY($1::text[])');
    expect(text).toContain("AND p.description <> ''");
    expect(text).toContain('seen_l.posting_id = p.id');
    expect(sql.values[0]).toEqual(['ashby', 'lever']);
    expect(prisma.boardIndexSite.findMany).toHaveBeenCalledWith({
      where: { warm_at: { not: null }, last_run_at: { not: null } },
      select: { last_run_at: true },
    });
  });

  it('says no check date while no site is warm', async () => {
    prisma.boardIndexSite.findMany.mockResolvedValue([]);

    await expect(service.stats()).resolves.toMatchObject({ checkedAt: null });
  });

  it('counts once for callers that ask at the same time', async () => {
    const held = deferred<typeof companyRows>();
    prisma.$queryRaw.mockReturnValueOnce(held.promise);

    const first = service.stats();
    const second = service.stats();
    held.resolve(companyRows);

    await expect(first).resolves.toMatchObject({ jobs: 15 });
    await expect(second).resolves.toMatchObject({ jobs: 15 });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('serves the kept numbers for 30 min, then serves them while one recount runs', async () => {
    await service.stats();
    jest.setSystemTime(NOW.getTime() + BOARD_STATS_TTL_MS - 1);
    await service.stats();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);

    jest.setSystemTime(NOW.getTime() + BOARD_STATS_TTL_MS);
    const held = deferred<typeof companyRows>();
    prisma.$queryRaw.mockReturnValueOnce(held.promise);
    // Past the age: the old numbers at once, and one recount for both calls.
    await expect(service.stats()).resolves.toMatchObject({ jobs: 15 });
    await expect(service.stats()).resolves.toMatchObject({ jobs: 15 });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);

    held.resolve([{ company: 'Initech', jobs: 7 }]);
    await held.promise;
    await jest.advanceTimersByTimeAsync(0);
    await expect(service.stats()).resolves.toMatchObject({
      jobs: 7,
      companies: 1,
      computedAt: new Date(NOW.getTime() + BOARD_STATS_TTL_MS).toISOString(),
    });
  });

  it('keeps the last numbers when a recount fails, and logs it', async () => {
    await service.stats();
    jest.setSystemTime(NOW.getTime() + BOARD_STATS_TTL_MS);
    prisma.$queryRaw.mockRejectedValueOnce(new Error('connection lost'));

    await expect(service.stats()).resolves.toMatchObject({ jobs: 15 });
    await jest.advanceTimersByTimeAsync(0);

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('the last numbers are kept'),
      expect.any(String),
    );
    await expect(service.stats()).resolves.toMatchObject({
      jobs: 15,
      computedAt: NOW.toISOString(),
    });
  });

  it('answers 503 STATS_UNAVAILABLE before anything was counted, and counts again on the next call', async () => {
    prisma.$queryRaw.mockRejectedValueOnce(new Error('connection lost'));

    const error = await service.stats().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(503);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'STATS_UNAVAILABLE',
    });

    await expect(service.stats()).resolves.toMatchObject({ jobs: 15 });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  describe('at boot', () => {
    const nodeEnv = process.env.NODE_ENV;

    afterEach(() => {
      process.env.NODE_ENV = nodeEnv;
    });

    it('counts in the background, so the first visitor gets kept numbers', async () => {
      process.env.NODE_ENV = 'development';

      service.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(0);
      await service.stats();

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('does nothing under NODE_ENV=test', () => {
      process.env.NODE_ENV = 'test';

      service.onApplicationBootstrap();

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('does not throw when the boot count fails', async () => {
      process.env.NODE_ENV = 'development';
      prisma.$queryRaw.mockRejectedValueOnce(new Error('connection lost'));

      expect(() => service.onApplicationBootstrap()).not.toThrow();
      await jest.advanceTimersByTimeAsync(0);

      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });
});
