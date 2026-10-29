import { HttpException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { LoggerService } from '../../logger/logger.service';
import type { JobSearchService } from '../shared/services/job-search.service';
import {
  BOARD_STATS_RETRY_MS,
  BOARD_STATS_TRANSACTION_TIMEOUT_MS,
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

/** Whether an error is the 503 `STATS_UNAVAILABLE`. */
function isUnavailable(error: unknown): boolean {
  return (
    error instanceof HttpException &&
    error.getStatus() === 503 &&
    (error.getResponse() as { code?: string }).code === 'STATS_UNAVAILABLE'
  );
}

describe('JobBoardStatsService', () => {
  let companyRows: Array<{ company: string; jobs: number }>;
  /** The transaction's own client: every read of a count goes through it. */
  let tx: {
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
    boardIndexSite: { findMany: jest.Mock };
  };
  let prisma: { $transaction: jest.Mock };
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
    tx = {
      $executeRaw: jest.fn(() => Promise.resolve(0)),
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
    prisma = {
      $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) =>
        run(tx),
      ),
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
      ageHistogram: new Array<number>(60).fill(0),
    });

    const sql = tx.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    const text = sql.text.replace(/\s+/g, ' ');
    expect(text).toContain('GROUP BY v.company');
    expect(text).toContain('WHERE p.source = ANY($1::text[])');
    expect(text).toContain("AND p.description <> ''");
    expect(text).toContain('seen_l.posting_id = p.id');
    expect(sql.values[0]).toEqual(['ashby', 'lever']);
    expect(tx.boardIndexSite.findMany).toHaveBeenCalledWith({
      where: {
        warm_at: { not: null },
        last_run_at: { not: null },
        site: { notIn: [] },
      },
      select: { last_run_at: true },
    });
  });

  it('counts open jobs of every age: only the seen rule binds a date in the visible jobs, the age cut is the histogram only', async () => {
    await service.stats();

    const sql = tx.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    const text = sql.text.replace(/\s+/g, ' ');
    const visible = text.slice(0, text.indexOf('SELECT v.company'));
    expect(visible).not.toContain('posted_at >');
    expect(visible).not.toContain('first_seen_at >');
    // The job and company counts group every visible row; only the
    // histogram rows stop at 60 days.
    expect(text).toMatch(
      /SELECT v\.company, NULL::int AS day, count\(\*\)::int AS jobs FROM v GROUP BY v\.company UNION ALL/,
    );
    expect(text).toContain('WHERE a.day < $');
    const seenSince = new Date(NOW.getTime() - 14 * 24 * 60 * 60 * 1000);
    expect(sql.values.filter((value) => value instanceof Date)).toEqual([
      seenSince,
      seenSince,
      NOW,
    ]);
    expect(sql.values.at(-1)).toBe(60);
  });

  it('counts the visible jobs by day of age (posted, else first seen) in the same read, 60 days, 0 where none', async () => {
    tx.$queryRaw.mockResolvedValueOnce([
      { company: 'Globex', day: null, jobs: 4 },
      { company: 'Initech', day: null, jobs: 3 },
      { company: null, day: 0, jobs: 2 },
      { company: null, day: 1, jobs: 4 },
      { company: null, day: 59, jobs: 1 },
    ]);

    const stats = await service.stats();

    // Day rows add to neither the job nor the company count.
    expect(stats).toMatchObject({ jobs: 7, companies: 2 });
    expect(stats.ageHistogram).toHaveLength(60);
    expect(stats.ageHistogram.slice(0, 3)).toEqual([2, 4, 0]);
    expect(stats.ageHistogram[59]).toBe(1);
    expect(stats.ageHistogram.reduce((sum, count) => sum + count, 0)).toBe(7);
    const text = (tx.$queryRaw.mock.calls[0][0] as Prisma.Sql).text.replace(
      /\s+/g,
      ' ',
    );
    expect(text).toContain(
      'coalesce(p.posted_at, p.first_seen_at) AS fresh_at',
    );
    expect(text).toContain('GREATEST(0, floor(extract(epoch FROM (');
  });

  it('counts in a transaction whose reads stop after 30 s, set before the count', async () => {
    await service.stats();

    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: BOARD_STATS_TRANSACTION_TIMEOUT_MS,
    });
    const [strings] = tx.$executeRaw.mock.calls[0] as [TemplateStringsArray];
    expect(strings.join('')).toBe("SET LOCAL statement_timeout = '30s'");
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[0],
    );
  });

  it('leaves a site switched off here out of the check date', async () => {
    const before = process.env.JOBS_LEVER_DISABLED;
    process.env.JOBS_LEVER_DISABLED = 'true';
    try {
      await service.stats();
    } finally {
      if (before === undefined) {
        delete process.env.JOBS_LEVER_DISABLED;
      } else {
        process.env.JOBS_LEVER_DISABLED = before;
      }
    }

    expect(tx.boardIndexSite.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ site: { notIn: ['lever'] } }),
      }),
    );
  });

  it('says no check date while no site is warm', async () => {
    tx.boardIndexSite.findMany.mockResolvedValue([]);

    await expect(service.stats()).resolves.toMatchObject({ checkedAt: null });
  });

  it('counts once for callers that ask at the same time', async () => {
    const held = deferred<typeof companyRows>();
    tx.$queryRaw.mockReturnValueOnce(held.promise);

    const first = service.stats();
    const second = service.stats();
    held.resolve(companyRows);

    await expect(first).resolves.toMatchObject({ jobs: 15 });
    await expect(second).resolves.toMatchObject({ jobs: 15 });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('serves the kept numbers for 30 min, then serves them while one recount runs', async () => {
    await service.stats();
    jest.setSystemTime(NOW.getTime() + BOARD_STATS_TTL_MS - 1);
    await service.stats();
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);

    jest.setSystemTime(NOW.getTime() + BOARD_STATS_TTL_MS);
    const held = deferred<typeof companyRows>();
    tx.$queryRaw.mockReturnValueOnce(held.promise);
    // Past the age: the old numbers at once, and one recount for both calls.
    await expect(service.stats()).resolves.toMatchObject({ jobs: 15 });
    await expect(service.stats()).resolves.toMatchObject({ jobs: 15 });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);

    held.resolve([{ company: 'Initech', jobs: 7 }]);
    await held.promise;
    await jest.advanceTimersByTimeAsync(0);
    await expect(service.stats()).resolves.toMatchObject({
      jobs: 7,
      companies: 1,
      computedAt: new Date(NOW.getTime() + BOARD_STATS_TTL_MS).toISOString(),
    });
  });

  it('keeps the last numbers when a recount fails, logs it, and starts no other count for 2 min', async () => {
    await service.stats();
    jest.setSystemTime(NOW.getTime() + BOARD_STATS_TTL_MS);
    tx.$queryRaw.mockRejectedValueOnce(
      new Error('canceling statement due to statement timeout'),
    );

    await expect(service.stats()).resolves.toMatchObject({ jobs: 15 });
    await jest.advanceTimersByTimeAsync(0);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('the last numbers are kept'),
      expect.any(String),
    );

    // Within the backoff: the old numbers, no recount.
    jest.setSystemTime(
      NOW.getTime() + BOARD_STATS_TTL_MS + BOARD_STATS_RETRY_MS - 1,
    );
    await expect(service.stats()).resolves.toMatchObject({
      jobs: 15,
      computedAt: NOW.toISOString(),
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);

    // After it: one recount, and its numbers next.
    jest.setSystemTime(
      NOW.getTime() + BOARD_STATS_TTL_MS + BOARD_STATS_RETRY_MS,
    );
    tx.$queryRaw.mockResolvedValueOnce([{ company: 'Initech', jobs: 7 }]);
    await service.stats();
    await jest.advanceTimersByTimeAsync(0);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
    await expect(service.stats()).resolves.toMatchObject({ jobs: 7 });
  });

  it('answers 503 STATS_UNAVAILABLE when the first count fails or times out, at once for 2 min, then counts again', async () => {
    prisma.$transaction.mockRejectedValueOnce(
      new Error('Transaction already closed: the timeout passed'),
    );

    expect(isUnavailable(await service.stats().catch((e: unknown) => e))).toBe(
      true,
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);

    // Within the backoff: the 503 without a count.
    jest.setSystemTime(NOW.getTime() + BOARD_STATS_RETRY_MS - 1);
    expect(isUnavailable(await service.stats().catch((e: unknown) => e))).toBe(
      true,
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);

    jest.setSystemTime(NOW.getTime() + BOARD_STATS_RETRY_MS);
    await expect(service.stats()).resolves.toMatchObject({ jobs: 15 });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('lets a caller join a count under way during the backoff', async () => {
    prisma.$transaction.mockRejectedValueOnce(new Error('connection lost'));
    await service.stats().catch(() => undefined);

    // A background count (the boot's) started during the backoff is joined, not refused.
    jest.setSystemTime(NOW.getTime() + 1000);
    const held = deferred<typeof companyRows>();
    tx.$queryRaw.mockReturnValueOnce(held.promise);
    const nodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      service.onApplicationBootstrap();
    } finally {
      process.env.NODE_ENV = nodeEnv;
    }
    const joined = service.stats();
    held.resolve(companyRows);

    await expect(joined).resolves.toMatchObject({ jobs: 15 });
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

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('does nothing under NODE_ENV=test', () => {
      process.env.NODE_ENV = 'test';

      service.onApplicationBootstrap();

      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('does not throw when the boot count fails', async () => {
      process.env.NODE_ENV = 'development';
      tx.$queryRaw.mockRejectedValueOnce(new Error('connection lost'));

      expect(() => service.onApplicationBootstrap()).not.toThrow();
      await jest.advanceTimersByTimeAsync(0);

      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });
});
