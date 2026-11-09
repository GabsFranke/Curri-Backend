import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { JobSearchService } from '../shared/services/job-search.service';
import {
  DESCRIPTION_CHECK_UNREAD_FROM_BYTES,
  JobBoardSitemapService,
  MIN_INDEXABLE_DESCRIPTION_CHARS,
  SITEMAP_MARGIN_MS,
  SITEMAP_MAX_URLS,
  SITEMAP_PAGE_SIZE,
  SITEMAP_PLAN_TRANSACTION_TIMEOUT_MS,
  SITEMAP_PLAN_TTL_MS,
  sitemapVisibleSql,
} from './job-board-sitemap.service';

const mockWarn = jest.fn();
jest.mock('../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: jest.fn(),
    warn: mockWarn,
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

const NOW = new Date('2026-11-08T10:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
/** The rule's two dates at NOW: a day's margin before the job page's. */
const EXPIRES_AFTER = new Date(NOW.getTime() + DAY);
const POSTED_SINCE = new Date(NOW.getTime() - 90 * DAY + DAY);

/** A promise and its resolve/reject, for plans held open. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flat = (sql: Prisma.Sql) => sql.text.replace(/\s+/g, ' ');

describe('sitemapVisibleSql', () => {
  it('lets through the given sources, with 80 characters of full text, not May be closed within a day', () => {
    const sql = sitemapVisibleSql(['ashby', 'careerjet'], NOW);

    expect(SITEMAP_MARGIN_MS).toBe(DAY);
    expect(flat(sql)).toBe(
      'p.source = ANY($1::text[]) AND p.description_complete' +
        ' AND CASE WHEN octet_length(p.description) < $2 THEN false' +
        ' WHEN octet_length(p.description) >= $3 THEN true' +
        " ELSE char_length(btrim(p.description, ' ' || chr(9) || chr(10) || chr(13))) >= $4 END" +
        ' AND (p.expires_at IS NULL OR p.expires_at > $5::timestamptz)' +
        " AND (p.posted_at IS NULL OR p.posted_at >= ($6::timestamptz AT TIME ZONE 'UTC'))",
    );
    expect(MIN_INDEXABLE_DESCRIPTION_CHARS).toBe(80);
    expect(sql.values).toEqual([
      ['ashby', 'careerjet'],
      MIN_INDEXABLE_DESCRIPTION_CHARS,
      DESCRIPTION_CHECK_UNREAD_FROM_BYTES,
      MIN_INDEXABLE_DESCRIPTION_CHARS,
      EXPIRES_AFTER,
      POSTED_SINCE,
    ]);
  });

  it('reads a description only when its stored size is between 80 bytes and 1,000: one of 1,000 bytes holds 250 characters at least', () => {
    expect(DESCRIPTION_CHECK_UNREAD_FROM_BYTES).toBe(1000);
    expect(
      Math.floor(DESCRIPTION_CHECK_UNREAD_FROM_BYTES / 4),
    ).toBeGreaterThanOrEqual(MIN_INDEXABLE_DESCRIPTION_CHARS);
  });
});

describe('JobBoardSitemapService', () => {
  /** The plan transaction's own client. */
  let tx: { $executeRaw: jest.Mock; $queryRaw: jest.Mock };
  let prisma: { $transaction: jest.Mock; $queryRaw: jest.Mock };
  let terms: jest.Mock;
  let service: JobBoardSitemapService;

  /** The stored sources, then the page marks, as the plan reads them. */
  function planReads(
    sources: string[],
    marks: Array<{ id: string; total: number }>,
  ): void {
    tx.$queryRaw
      .mockResolvedValueOnce(sources.map((source) => ({ source })))
      .mockResolvedValueOnce(marks);
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    tx = {
      $executeRaw: jest.fn(() => Promise.resolve(0)),
      $queryRaw: jest.fn(),
    };
    prisma = {
      $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) =>
        run(tx),
      ),
      $queryRaw: jest.fn(() =>
        Promise.resolve([
          {
            source: 'greenhouse',
            external_id: 'acme/4012345',
            updated_at: new Date('2026-11-01T08:00:00.000Z'),
          },
        ]),
      ),
    };
    // greenhouse and careerjet allow syndication; smartrecruiters does
    // not; a source no provider describes gets the defaults (false).
    terms = jest.fn((source: string) => ({
      attributionName: null,
      syndicationAllowed: source === 'greenhouse' || source === 'careerjet',
    }));
    service = new JobBoardSitemapService(
      prisma as unknown as PrismaService,
      { getListingTerms: terms } as unknown as JobSearchService,
    );
    planReads(
      ['careerjet', 'greenhouse', 'manual', 'retired', 'smartrecruiters'],
      [
        { id: '0a', total: 91_000 },
        { id: '5b', total: 91_000 },
        { id: 'c3', total: 91_000 },
      ],
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('counts the postings of the sources whose terms allow syndication, never the manual source, with a 30 s read limit', async () => {
    await expect(service.summary()).resolves.toEqual({
      count: 91_000,
      pageSize: SITEMAP_PAGE_SIZE,
    });

    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: SITEMAP_PLAN_TRANSACTION_TIMEOUT_MS,
    });
    expect(tx.$executeRaw.mock.calls[0][0]).toEqual([
      "SET LOCAL statement_timeout = '30s'",
    ]);
    expect(terms).not.toHaveBeenCalledWith('manual');
    const sources = tx.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(flat(sources)).toContain('WITH RECURSIVE s AS');
    expect(flat(sources)).toContain('WHERE p.source > s.source');
    const marks = tx.$queryRaw.mock.calls[1][0] as Prisma.Sql;
    expect(flat(marks)).toContain('row_number() OVER (ORDER BY p.id) AS n');
    expect(flat(marks)).toContain('WHERE p.source = ANY($1::text[])');
    expect(flat(marks)).toContain('WHERE r.n % $7 = 1 ORDER BY r.id');
    expect(marks.values).toEqual([
      ['careerjet', 'greenhouse'],
      MIN_INDEXABLE_DESCRIPTION_CHARS,
      DESCRIPTION_CHECK_UNREAD_FROM_BYTES,
      MIN_INDEXABLE_DESCRIPTION_CHARS,
      EXPIRES_AFTER,
      POSTED_SINCE,
      SITEMAP_PAGE_SIZE,
    ]);
  });

  it("reads a middle page's id range again under the rule, at most 50,000, as source, external id and last write", async () => {
    await expect(service.page(1)).resolves.toEqual({
      urls: [
        {
          source: 'greenhouse',
          externalId: 'acme/4012345',
          lastModified: '2026-11-01T08:00:00.000Z',
        },
      ],
    });

    const sql = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(flat(sql)).toContain(
      'AND p.id >= $7 AND p.id < $8 ORDER BY p.id LIMIT $9',
    );
    expect(sql.values).toEqual([
      ['careerjet', 'greenhouse'],
      MIN_INDEXABLE_DESCRIPTION_CHARS,
      DESCRIPTION_CHECK_UNREAD_FROM_BYTES,
      MIN_INDEXABLE_DESCRIPTION_CHARS,
      EXPIRES_AFTER,
      POSTED_SINCE,
      '5b',
      'c3',
      SITEMAP_MAX_URLS + 1,
    ]);
  });

  it('reads the first page with no lower bound (an id added below its first lands there), and the last with no end', async () => {
    await service.page(0);
    await service.page(2);

    const first = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(flat(first)).toContain('AND p.id < $7 ORDER BY p.id LIMIT $8');
    expect(first.values.slice(6)).toEqual(['5b', SITEMAP_MAX_URLS + 1]);
    const last = prisma.$queryRaw.mock.calls[1][0] as Prisma.Sql;
    expect(flat(last)).toContain('AND p.id >= $7 ORDER BY p.id LIMIT $8');
    expect(last.values.slice(6)).toEqual(['c3', SITEMAP_MAX_URLS + 1]);
  });

  it('lists at most 50,000 job pages, warning when a page holds more', async () => {
    const row = {
      source: 'greenhouse',
      external_id: 'x',
      updated_at: new Date('2026-11-01T08:00:00.000Z'),
    };
    prisma.$queryRaw.mockResolvedValueOnce(
      Array.from({ length: SITEMAP_MAX_URLS + 1 }, () => row),
    );

    const { urls } = await service.page(1);

    expect(urls).toHaveLength(SITEMAP_MAX_URLS);
    expect(mockWarn).toHaveBeenCalledWith(
      expect.stringContaining('Sitemap page 1 holds more than 50000'),
    );
  });

  it('warns about no page that holds 50,000 or fewer', async () => {
    mockWarn.mockClear();

    await service.page(1);

    expect(mockWarn).not.toHaveBeenCalled();
  });

  it.each([3, -1, 1.5])(
    'answers no job pages for the page %s, reading none',
    async (page) => {
      await expect(service.page(page)).resolves.toEqual({ urls: [] });

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    },
  );

  it('counts nothing when no stored source allows syndication', async () => {
    tx.$queryRaw.mockReset();
    tx.$queryRaw.mockResolvedValueOnce([{ source: 'smartrecruiters' }]);

    await expect(service.summary()).resolves.toEqual({
      count: 0,
      pageSize: SITEMAP_PAGE_SIZE,
    });
    await expect(service.page(0)).resolves.toEqual({ urls: [] });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('counts nothing when no posting passes the rule', async () => {
    tx.$queryRaw.mockReset();
    planReads(['greenhouse'], []);

    await expect(service.summary()).resolves.toEqual({
      count: 0,
      pageSize: SITEMAP_PAGE_SIZE,
    });
    await expect(service.page(0)).resolves.toEqual({ urls: [] });
  });

  it('keeps its plan for 6 hours, then makes another', async () => {
    expect(SITEMAP_PLAN_TTL_MS).toBe(6 * 60 * 60 * 1000);
    await service.summary();
    await service.page(0);
    jest.setSystemTime(NOW.getTime() + SITEMAP_PLAN_TTL_MS - 1);
    await service.page(1);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);

    planReads(['greenhouse'], [{ id: '11', total: 7 }]);
    jest.setSystemTime(NOW.getTime() + SITEMAP_PLAN_TTL_MS);

    await expect(service.summary()).resolves.toEqual({
      count: 7,
      pageSize: SITEMAP_PAGE_SIZE,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('shares one plan between callers while it is made', async () => {
    const held = deferred<unknown>();
    prisma.$transaction.mockImplementationOnce(() => held.promise);

    const summary = service.summary();
    const page = service.page(0);
    held.resolve({
      sources: ['greenhouse'],
      count: 2,
      starts: ['0a'],
      madeAt: NOW.getTime(),
    });

    await expect(summary).resolves.toEqual({
      count: 2,
      pageSize: SITEMAP_PAGE_SIZE,
    });
    await expect(page).resolves.toMatchObject({ urls: [expect.anything()] });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('keeps no failed plan: the next call tries again', async () => {
    prisma.$transaction.mockRejectedValueOnce(new Error('database down'));

    await expect(service.summary()).rejects.toThrow('database down');
    await expect(service.summary()).resolves.toEqual({
      count: 91_000,
      pageSize: SITEMAP_PAGE_SIZE,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });
});
