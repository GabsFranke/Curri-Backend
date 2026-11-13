import { Prisma } from '@prisma/client';
import { JobProviderError } from '../errors/job-errors';
import {
  type BackgroundLeaseService,
  BoardLeaseLostError,
} from './background-lease.service';
import type {
  BacklogJob,
  BoardPostingsStore,
  BoardWriteResult,
  DescriptionOutcome,
} from './board-postings.store';
import {
  BOARD_FAILED_RETRY_AFTER_MS,
  BoardRefresher,
  formatDuration,
  isDataWriteError,
  isLockConflictError,
} from './board-refresher.service';
import type { BoardRegistryService, DueBoard } from './board-registry.service';
import type { BoardSite } from './board-sites';
import {
  BoardWriteQueue,
  isConnectionWriteError,
  isExpiredTransactionError,
} from './board-write-queue';
import type { CurrencyRatesReader } from './currency-rates.reader';
import type {
  BoardRead,
  BoardReader,
  BoardRef,
  DescriptionTarget,
} from './readers/board-reader';

const mockLog = jest.fn();
const mockWarn = jest.fn();
const mockDebug = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: mockLog,
    warn: mockWarn,
    error: jest.fn(),
    debug: mockDebug,
  })),
}));

const T0 = new Date('2026-10-16T06:00:00Z').getTime();
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

/** A refresher whose pauses only move the fake clock, and record themselves. */
class TestRefresher extends BoardRefresher {
  readonly sleeps: number[] = [];
  readersBySite: Partial<Record<BoardSite, BoardReader>> = {};

  protected sleep(ms: number): Promise<void> {
    this.sleeps.push(ms);
    jest.setSystemTime(Date.now() + Math.max(ms, 0));
    return Promise.resolve();
  }

  protected readerFor(site: BoardSite): BoardReader {
    return this.readersBySite[site]!;
  }
}

function due(slug: string, status: DueBoard['status'] = 'active'): DueBoard {
  return {
    id: `id-${slug}`,
    slug,
    status,
    origin: 'crawl',
    company_name: null,
    company_name_source: null,
    captures: null,
    next_refresh_at: null,
    last_read_had_jobs: false,
    unfinished_reads: 0,
    consecutive_missing: 0,
    consecutive_failures: 0,
  };
}

function written(
  status: BoardWriteResult['status'],
  more: Partial<BoardWriteResult> = {},
): BoardWriteResult {
  return {
    status,
    listed: 1,
    added: 1,
    rewritten: 0,
    closed: 0,
    shared: 0,
    ...more,
  };
}

const OK: BoardRead = { status: 'ok', listedIds: ['1'], jobs: [] };

function throttle(retryAfterMs = 60_000): JobProviderError {
  return new JobProviderError('greenhouse', 'rate_limited', 'slow down', {
    status: 429,
    retryAfterMs,
  });
}

function setup(boards: DueBoard[] = [due('a'), due('b')]) {
  const tx = { marker: 'tx' };
  const registry = {
    dueBoards: jest.fn().mockResolvedValue(boards),
    addBoards: jest.fn().mockResolvedValue(1),
  };
  const store = {
    quarantinedBoards: jest.fn().mockResolvedValue([]),
    claim: jest.fn().mockResolvedValue(true),
    releaseClaim: jest.fn().mockResolvedValue(undefined),
    releaseClaimOutsideLease: jest.fn().mockResolvedValue(undefined),
    storedJobs: jest.fn().mockResolvedValue(new Map()),
    writeBoardRead: jest.fn().mockResolvedValue(written('active')),
    writeBoardFailure: jest.fn().mockResolvedValue(undefined),
    nextDescriptionBatch: jest.fn().mockResolvedValue([]),
    writeDescriptions: jest.fn().mockResolvedValue(undefined),
    finishSite: jest.fn().mockResolvedValue({ warmAt: null, warmedNow: false }),
    markWarm: jest.fn().mockResolvedValue({ warmAt: null, warmedNow: false }),
    jobCount: jest.fn().mockResolvedValue(1_234),
    undescribed: jest.fn().mockResolvedValue({ waiting: 5, recent: 2 }),
    tableBytes: jest.fn().mockResolvedValue({
      job_postings: 0,
      board_listings: 0,
      board_posting_state: 0,
    }),
    closeOrphans: jest.fn().mockResolvedValue({ closed: 0, lastId: null }),
    pruneClosed: jest.fn().mockResolvedValue({ deleted: 0, lastId: null }),
    boardBySlug: jest.fn(),
    boardJobCounts: jest.fn().mockResolvedValue({ jobs: 3, recent: 1 }),
  };
  const queue = {
    run: jest.fn((fn: (client: unknown) => Promise<unknown>) => fn(tx)),
  };
  const toUsd = jest.fn(() => null);
  const rates = { load: jest.fn().mockResolvedValue(toUsd) };
  const reader = {
    site: 'greenhouse' as const,
    usage: { requests: 0, bytes: 0 },
    readBoard: jest.fn((_board: BoardRef, _stored?: unknown) => {
      reader.usage.requests += 1;
      reader.usage.bytes += 250_000_000;
      return Promise.resolve(OK);
    }),
    readDescription: undefined as
      undefined | jest.Mock<Promise<{ description: string; url?: string }>>,
  };
  const refresher = new TestRefresher(
    registry as unknown as BoardRegistryService,
    store as unknown as BoardPostingsStore,
    queue as unknown as BoardWriteQueue,
    rates as unknown as CurrencyRatesReader,
    ...([undefined, undefined, undefined, undefined] as unknown as [
      never,
      never,
      never,
      never,
    ]),
  );
  refresher.readersBySite.greenhouse = reader;
  return { tx, registry, store, queue, reader, refresher, rates, toUsd };
}

function options(stopInMs = 20 * HOUR, signal?: AbortSignal) {
  return { stopAt: new Date(Date.now() + stopInMs), signal };
}

/** A backlog job; recent (posted within the max posting age) unless said. */
function target(id: string, recent = true): BacklogJob {
  return { id: `row-${id}`, externalId: id, slug: 'acme', recent };
}

function logged(mock: jest.Mock): string[] {
  return mock.mock.calls.map(([message]) => String(message));
}

/** A raw query that Postgres refused with SQLSTATE `sqlState`, as Prisma 7 reports it. */
function rawQueryError(
  sqlState: string,
  message: string,
): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(
    `Raw query failed. Code: \`${sqlState}\`. Message: \`${message}\``,
    {
      code: 'P2010',
      clientVersion: '7.10.1',
      meta: {
        driverAdapterError: {
          name: 'DriverAdapterError',
          cause: { originalCode: sqlState, originalMessage: message },
        },
      },
    },
  );
}

/** A Prisma request error of `code` (a transaction or conflict error). */
function requestError(code: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`Prisma ${code}`, {
    code,
    clientVersion: '7.10.1',
  });
}

/** A query that never reached the server: Prisma 7 passes Node's code on (Prisma 6's P1001). */
function unreachableError(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(
    'Invalid `prisma.$executeRaw()` invocation',
    { code: 'ECONNREFUSED', clientVersion: '7.10.1' },
  );
}

/** A transaction that could not start on an unreachable server: the driver's own error. */
function unreachableAtTransactionStart(): Error {
  return Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' });
}

/** No pooled connection within `connectionTimeoutMillis`, as `pg` reports it (Prisma 6's P2024). */
function poolTimeoutError(): Error {
  return new Error('timeout exceeded when trying to connect');
}

/** A connection the server closed mid request, as `pg` reports it (Prisma 6's P1017). */
function droppedConnectionError(): Error {
  return new Error('Connection terminated unexpectedly');
}

/** A transaction error (P2028) as Prisma reports `error` (its `meta.error`). */
function transactionError(
  error: string,
  invocation = '',
): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(
    `${invocation}Transaction API error: ${error}`,
    { code: 'P2028', clientVersion: '7.10.1', meta: { error } },
  );
}

/** A query of a write transaction that ran past its 30 s timeout. */
function expiredTransaction(): Prisma.PrismaClientKnownRequestError {
  return transactionError(
    'Transaction already closed: A query cannot be executed on an expired transaction. The timeout for this transaction was 30000 ms, however 30012 ms passed since the start of the transaction. Consider increasing the interactive transaction timeout or doing less work in the transaction.',
    '\nInvalid `prisma.$executeRaw()` invocation:\n\n\n',
  );
}

describe('BoardRefresher', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
    mockLog.mockClear();
    mockWarn.mockClear();
    mockDebug.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('claims, reads and writes every due board in order, then ends the site', async () => {
    const { tx, registry, store, reader, refresher, rates, toUsd } = setup([
      due('pending-one', 'pending'),
      due('a'),
    ]);

    const summary = await refresher.runSite('greenhouse', options());

    expect(registry.dueBoards).toHaveBeenCalledWith('greenhouse', new Date(T0));
    expect(reader.readBoard.mock.calls.map(([board]) => board)).toEqual([
      { id: 'id-pending-one', slug: 'pending-one', status: 'pending' },
      { id: 'id-a', slug: 'a', status: 'active' },
    ]);
    expect(store.claim.mock.invocationCallOrder[0]).toBeLessThan(
      reader.readBoard.mock.invocationCallOrder[0],
    );
    expect(store.writeBoardRead).toHaveBeenCalledWith(
      tx,
      'greenhouse',
      'id-a',
      OK,
      expect.any(Date),
      toUsd,
    );
    // The rates are read once for the pass.
    expect(rates.load).toHaveBeenCalledTimes(1);
    expect(store.finishSite).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({
      ended: 'finished',
      boards: 2,
      withJobs: 2,
      added: 2,
      jobs: 1_234,
      requests: 2,
      bytes: 500_000_000,
    });
  });

  it('closes the postings no board lists once the site is warm, batch by batch', async () => {
    const { tx, store, refresher } = setup([due('a')]);
    store.finishSite.mockResolvedValue({
      warmAt: new Date(T0),
      warmedNow: false,
    });
    store.closeOrphans
      .mockResolvedValueOnce({ closed: 500, lastId: 'p-500' })
      .mockResolvedValueOnce({ closed: 7, lastId: 'p-900' })
      .mockResolvedValueOnce({ closed: 0, lastId: null });

    await refresher.runSite('greenhouse', options());

    expect(store.closeOrphans.mock.calls).toEqual([
      [tx, 'greenhouse', ''],
      [tx, 'greenhouse', 'p-500'],
      [tx, 'greenhouse', 'p-900'],
    ]);
    expect(store.closeOrphans.mock.invocationCallOrder[0]).toBeGreaterThan(
      store.finishSite.mock.invocationCallOrder[0],
    );
    expect(logged(mockLog)).toContain(
      'Board index greenhouse: 507 postings no board lists closed',
    );
  });

  it('deletes the closed postings no one holds at the end of every pass, batch by batch, warm or not', async () => {
    const { tx, store, refresher } = setup([due('a')]);
    store.pruneClosed
      .mockResolvedValueOnce({ deleted: 498, lastId: 'p-500' })
      .mockResolvedValueOnce({ deleted: 5, lastId: 'p-900' })
      .mockResolvedValueOnce({ deleted: 0, lastId: null });

    await refresher.runSite('greenhouse', options());

    expect(store.pruneClosed.mock.calls).toEqual([
      [tx, 'greenhouse', ''],
      [tx, 'greenhouse', 'p-500'],
      [tx, 'greenhouse', 'p-900'],
    ]);
    expect(store.pruneClosed.mock.invocationCallOrder[0]).toBeGreaterThan(
      store.finishSite.mock.invocationCallOrder[0],
    );
    expect(logged(mockLog)).toContain(
      'Board index greenhouse: 503 closed postings no one holds deleted',
    );
  });

  it('leaves the prune to the next pass when a batch loses a lock conflict', async () => {
    const { store, refresher } = setup([due('a')]);
    store.pruneClosed
      .mockResolvedValueOnce({ deleted: 7, lastId: 'p-500' })
      .mockRejectedValueOnce(
        rawQueryError('40P01', 'ERROR: deadlock detected'),
      );

    const summary = await refresher.runSite('greenhouse', options());

    expect(store.pruneClosed).toHaveBeenCalledTimes(2);
    expect(summary.ended).toBe('finished');
    expect(logged(mockWarn)).toContain(
      'Board index greenhouse: the prune of closed postings stopped after 7: Raw query failed. Code: `40P01`. Message: `ERROR: deadlock detected`; the next pass goes on',
    );
  });

  it('closes no posting of a site not warm yet', async () => {
    const { store, refresher } = setup([due('a')]);

    await refresher.runSite('greenhouse', options());

    expect(store.closeOrphans).not.toHaveBeenCalled();
  });

  it('logs one summary line per site', async () => {
    const { store, refresher } = setup([
      due('a'),
      due('b'),
      due('c'),
      due('d'),
      due('e'),
    ]);
    store.writeBoardRead
      .mockResolvedValueOnce(written('active', { added: 7_012, shared: 3 }))
      .mockResolvedValueOnce(written('empty', { added: 0 }))
      .mockResolvedValueOnce(written('missing', { added: 0, closed: 40 }))
      .mockResolvedValueOnce(written('retired', { added: 0 }));
    store.writeBoardFailure.mockResolvedValue(undefined);
    const reads = (
      refresher as unknown as {
        readersBySite: { greenhouse: { readBoard: jest.Mock } };
      }
    ).readersBySite.greenhouse.readBoard;
    reads
      .mockImplementationOnce(() => Promise.resolve(OK))
      .mockImplementationOnce(() => Promise.resolve(OK))
      .mockImplementationOnce(() => Promise.resolve(OK))
      .mockImplementationOnce(() => Promise.resolve(OK))
      .mockImplementation(() => Promise.reject(new Error('HTTP 500')));

    await refresher.runSite('greenhouse', options());

    expect(logged(mockLog).at(-1)).toBe(
      'Board index greenhouse: 5 boards in 15 min (1 with jobs, 1 empty, 1 not found, 1 retired, 1 failed); 1,234 jobs (+7,012 new, -40 closed, 3 shared with another board); 0 descriptions fetched, 5 waiting (2 within 30 days); 0 requests, 0.00 GB; paused 0 times for throttling',
    );
  });

  it('logs and skips quarantined boards once per run', async () => {
    const { store, refresher } = setup([]);
    store.quarantinedBoards.mockResolvedValue(['stuck']);

    await refresher.runSite('greenhouse', options());

    expect(store.quarantinedBoards).toHaveBeenCalledWith('greenhouse', 2);
    expect(logged(mockWarn)).toEqual([
      `Board index greenhouse: board "stuck" skipped: two reads never finished; reset with UPDATE "user_content"."company_boards" SET unfinished_reads = 0 WHERE site = 'greenhouse' AND slug = 'stuck'`,
    ]);
  });

  describe('throttles', () => {
    it('pause the site 60 s doubling per throttle in a row, then read the same board again, never a failure', async () => {
      const { store, reader, refresher } = setup([due('a'), due('b')]);
      reader.readBoard
        .mockRejectedValueOnce(throttle())
        .mockRejectedValueOnce(throttle())
        .mockRejectedValueOnce(throttle());

      const summary = await refresher.runSite('greenhouse', options());

      expect(refresher.sleeps).toEqual([MIN, 2 * MIN, 4 * MIN]);
      expect(reader.readBoard.mock.calls.map(([board]) => board.slug)).toEqual([
        'a',
        'a',
        'a',
        'a',
        'b',
      ]);
      expect(store.claim).toHaveBeenCalledTimes(2);
      expect(store.writeBoardFailure).not.toHaveBeenCalled();
      expect(summary).toMatchObject({ pauses: 3, failed: 0, withJobs: 2 });
      expect(logged(mockWarn)).toEqual([
        'Board index greenhouse: throttled on board "a"; pausing the site for 1 min',
        'Board index greenhouse: throttled on board "a"; pausing the site for 2 min',
        'Board index greenhouse: throttled on board "a"; pausing the site for 4 min',
      ]);
    });

    it('wait a longer Retry-After, and double up to 30 min at most', async () => {
      const { reader, refresher } = setup([due('a')]);
      reader.readBoard.mockRejectedValueOnce(throttle(45 * MIN));
      for (let index = 0; index < 6; index += 1) {
        reader.readBoard.mockRejectedValueOnce(throttle(1_000));
      }

      await refresher.runSite('greenhouse', options());

      expect(refresher.sleeps).toEqual([
        45 * MIN,
        2 * MIN,
        4 * MIN,
        8 * MIN,
        16 * MIN,
        30 * MIN,
        30 * MIN,
      ]);
    });

    it('stop the pass instead of pausing past the stop time, releasing the claim', async () => {
      const { store, reader, refresher } = setup([due('a'), due('b')]);
      reader.readBoard.mockRejectedValueOnce(throttle(2 * HOUR));

      const summary = await refresher.runSite('greenhouse', options(HOUR));

      expect(refresher.sleeps).toEqual([]);
      expect(store.releaseClaim).toHaveBeenCalledWith(
        expect.anything(),
        'id-a',
      );
      expect(store.writeBoardFailure).not.toHaveBeenCalled();
      expect(reader.readBoard).toHaveBeenCalledTimes(1);
      expect(summary.ended).toBe('stop time reached');
    });
  });

  describe('failures', () => {
    it('keep the board, and read it once more at least 15 min later at the end', async () => {
      const { store, reader, refresher } = setup([due('a'), due('b')]);
      reader.readBoard.mockRejectedValueOnce(
        new JobProviderError(
          'greenhouse',
          'http',
          'Greenhouse API error: HTTP 500',
        ),
      );

      const summary = await refresher.runSite('greenhouse', options());

      expect(store.writeBoardFailure).toHaveBeenCalledWith(
        expect.anything(),
        'id-a',
        'Greenhouse API error: HTTP 500',
        expect.any(Date),
      );
      expect(reader.readBoard.mock.calls.map(([board]) => board.slug)).toEqual([
        'a',
        'b',
        'a',
      ]);
      expect(refresher.sleeps).toHaveLength(1);
      expect(refresher.sleeps[0]).toBeLessThanOrEqual(
        BOARD_FAILED_RETRY_AFTER_MS,
      );
      expect(refresher.sleeps[0]).toBeGreaterThan(
        BOARD_FAILED_RETRY_AFTER_MS - MIN,
      );
      expect(store.claim).toHaveBeenCalledTimes(3);
      expect(summary).toMatchObject({ failed: 0, withJobs: 2 });
    });

    it('are retried only once in a run', async () => {
      const { store, reader, refresher } = setup([due('a')]);
      reader.readBoard.mockRejectedValue(new Error('shape changed'));

      const summary = await refresher.runSite('greenhouse', options());

      expect(reader.readBoard).toHaveBeenCalledTimes(2);
      expect(store.writeBoardFailure).toHaveBeenCalledTimes(2);
      expect(summary.failed).toBe(1);
    });

    it('include a write that fails on its data, which is logged', async () => {
      const { store, refresher } = setup([due('a')]);
      store.writeBoardRead.mockRejectedValue(
        rawQueryError('22P02', 'ERROR: invalid input syntax'),
      );

      const summary = await refresher.runSite('greenhouse', options());

      expect(store.writeBoardFailure).toHaveBeenCalledWith(
        expect.anything(),
        'id-a',
        'write failed: Raw query failed. Code: `22P02`. Message: `ERROR: invalid input syntax`',
        expect.any(Date),
      );
      expect(summary.failed).toBe(1);
      expect(logged(mockWarn)).toContain(
        'Board index greenhouse: could not write board "a": Raw query failed. Code: `22P02`. Message: `ERROR: invalid input syntax`',
      );
    });

    it('exclude a write that fails on the connection, which ends the pass', async () => {
      const { store, refresher } = setup([due('a'), due('b')]);
      const down = unreachableError();
      store.writeBoardRead.mockRejectedValueOnce(down);

      await expect(refresher.runSite('greenhouse', options())).rejects.toBe(
        down,
      );
      expect(store.writeBoardFailure).not.toHaveBeenCalled();
      expect(store.writeBoardRead).toHaveBeenCalledTimes(1);
      expect(store.finishSite).not.toHaveBeenCalled();
    });

    it('include a write that ran past its transaction timeout, kept as last_error, and the next board is read', async () => {
      const { store, reader, refresher } = setup([due('a'), due('b')]);
      store.writeBoardRead.mockRejectedValueOnce(expiredTransaction());

      const summary = await refresher.runSite('greenhouse', options());

      expect(store.writeBoardFailure).toHaveBeenCalledWith(
        expect.anything(),
        'id-a',
        expect.stringMatching(
          /^write failed: Invalid `prisma\.\$executeRaw\(\)` invocation: Transaction API error: Transaction already closed: A query cannot be executed on an expired transaction\./,
        ),
        expect.any(Date),
      );
      expect(reader.readBoard.mock.calls.map(([board]) => board.slug)).toEqual([
        'a',
        'b',
        'a',
      ]);
      expect(summary).toMatchObject({ ended: 'finished', withJobs: 2 });
      expect(store.finishSite).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a deadlock', rawQueryError('40P01', 'ERROR: deadlock detected')],
      [
        'a serialization failure',
        rawQueryError(
          '40001',
          'ERROR: could not serialize access due to concurrent update',
        ),
      ],
      [
        'a write conflict Prisma reports as P2034',
        new Prisma.PrismaClientKnownRequestError(
          'Transaction failed due to a write conflict or a deadlock. Please retry your transaction',
          { code: 'P2034', clientVersion: '7.10.1' },
        ),
      ],
    ])(
      'include a write that lost to another writer (%s), not tried again in it, and the next board is read',
      async (_label, error) => {
        const { store, reader, refresher } = setup([due('a'), due('b')]);
        store.writeBoardRead.mockRejectedValueOnce(error);

        const summary = await refresher.runSite('greenhouse', options());

        expect(store.writeBoardFailure).toHaveBeenCalledWith(
          expect.anything(),
          'id-a',
          `write failed: ${error.message}`,
          expect.any(Date),
        );
        expect(logged(mockWarn)).toContain(
          `Board index greenhouse: could not write board "a": ${error.message}`,
        );
        // Read again only once, at the end, as any failed board.
        expect(
          reader.readBoard.mock.calls.map(([board]) => board.slug),
        ).toEqual(['a', 'b', 'a']);
        expect(summary).toMatchObject({ ended: 'finished', withJobs: 2 });
      },
    );

    it('never log a URL', async () => {
      const { reader, refresher } = setup([due('a')]);
      reader.readBoard.mockRejectedValue(
        new JobProviderError(
          'greenhouse',
          'http',
          'Greenhouse API error: HTTP 502',
        ),
      );

      await refresher.runSite('greenhouse', options());

      for (const line of [
        ...logged(mockLog),
        ...logged(mockWarn),
        ...logged(mockDebug),
      ]) {
        expect(line).not.toMatch(/https?:\/\//);
      }
    });
  });

  describe('a write that fails on the connection, through the write queue', () => {
    /** {@link setup} with the real write queue over a lease mock. */
    function withQueue(boards: DueBoard[] = [due('a'), due('b')]) {
      const parts = setup(boards);
      const lease = {
        guardedTransaction: jest.fn(
          (fn: (client: unknown) => Promise<unknown>) => fn(parts.tx),
        ),
      };
      const refresher = new TestRefresher(
        parts.registry as unknown as BoardRegistryService,
        parts.store as unknown as BoardPostingsStore,
        new BoardWriteQueue(lease as unknown as BackgroundLeaseService),
        parts.rates as unknown as CurrencyRatesReader,
        ...([undefined, undefined, undefined, undefined] as unknown as [
          never,
          never,
          never,
          never,
        ]),
      );
      refresher.readersBySite.greenhouse = parts.reader;
      return { ...parts, lease, refresher };
    }

    it('is tried again 5 s later; once it goes through the pass carries on', async () => {
      const { store, reader, refresher } = withQueue();
      store.writeBoardRead.mockRejectedValueOnce(poolTimeoutError());

      const running = refresher.runSite('greenhouse', options());
      await jest.advanceTimersByTimeAsync(4_999);
      expect(store.writeBoardRead).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      const summary = await running;

      expect(
        store.writeBoardRead.mock.calls.map(([, , boardId]) => boardId),
      ).toEqual(['id-a', 'id-a', 'id-b']);
      // The same write was tried again; the board was not read again.
      expect(reader.readBoard.mock.calls.map(([board]) => board.slug)).toEqual([
        'a',
        'b',
      ]);
      expect(store.writeBoardFailure).not.toHaveBeenCalled();
      expect(summary).toMatchObject({
        ended: 'finished',
        boards: 2,
        withJobs: 2,
        failed: 0,
      });
      expect(logged(mockWarn)).toEqual([
        'Board index write failed on the database connection (timeout exceeded when trying to connect); trying it again in 5 s',
      ]);
    });

    it('ends the pass when it still fails after two more tries, 5 s and 15 s apart', async () => {
      const { store, reader, refresher } = withQueue();
      const down = unreachableError();
      store.writeBoardRead.mockRejectedValue(down);

      const outcome = refresher.runSite('greenhouse', options()).then(
        () => undefined,
        (error: unknown) => error,
      );
      await jest.advanceTimersByTimeAsync(5_000);
      expect(store.writeBoardRead).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(14_999);
      expect(store.writeBoardRead).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(1);

      await expect(outcome).resolves.toBe(down);
      expect(store.writeBoardRead).toHaveBeenCalledTimes(3);
      expect(reader.readBoard).toHaveBeenCalledTimes(1);
      expect(store.writeBoardFailure).not.toHaveBeenCalled();
      expect(store.finishSite).not.toHaveBeenCalled();
    });

    it('stops waiting to try again once the pass is aborted', async () => {
      const { store, refresher } = withQueue();
      const dropped = unreachableError();
      store.writeBoardRead.mockRejectedValue(dropped);
      const controller = new AbortController();

      const outcome = refresher
        .runSite('greenhouse', options(20 * HOUR, controller.signal))
        .then(
          () => undefined,
          (error: unknown) => error,
        );
      await jest.advanceTimersByTimeAsync(1_000);
      controller.abort();
      await jest.advanceTimersByTimeAsync(0);

      await expect(outcome).resolves.toBe(dropped);
      expect(store.writeBoardRead).toHaveBeenCalledTimes(1);
    });

    it('does not wait to try again when the pass was aborted during the write', async () => {
      const { store, refresher } = withQueue();
      const down = unreachableError();
      const controller = new AbortController();
      store.writeBoardRead.mockImplementationOnce(() => {
        controller.abort();
        return Promise.reject(down);
      });

      await expect(
        refresher.runSite('greenhouse', options(20 * HOUR, controller.signal)),
      ).rejects.toBe(down);
      expect(store.writeBoardRead).toHaveBeenCalledTimes(1);
    });

    it('never tries again a write whose connection closed, as its commit may have gone through', async () => {
      const { store, refresher } = withQueue();
      const dropped = droppedConnectionError();
      store.writeBoardRead.mockRejectedValueOnce(dropped);

      const outcome = refresher.runSite('greenhouse', options()).then(
        () => undefined,
        (error: unknown) => error,
      );
      await jest.advanceTimersByTimeAsync(20_000);

      await expect(outcome).resolves.toBe(dropped);
      expect(store.writeBoardRead).toHaveBeenCalledTimes(1);
      expect(store.writeBoardFailure).not.toHaveBeenCalled();
      expect(store.finishSite).not.toHaveBeenCalled();
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('never tries a lost lease again, and releases the claim outside the lease guard', async () => {
      const { store, refresher } = withQueue();
      store.writeBoardRead.mockRejectedValueOnce(new BoardLeaseLostError());

      await expect(
        refresher.runSite('greenhouse', options()),
      ).rejects.toBeInstanceOf(BoardLeaseLostError);
      expect(store.writeBoardRead).toHaveBeenCalledTimes(1);
      expect(store.releaseClaimOutsideLease).toHaveBeenCalledWith('id-a');
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('releases the claim outside the lease guard when the write fails for a reason that is not the board', async () => {
      const { store, refresher } = withQueue();
      const dropped = droppedConnectionError();
      store.writeBoardRead.mockRejectedValueOnce(dropped);

      await expect(refresher.runSite('greenhouse', options())).rejects.toBe(
        dropped,
      );
      expect(store.releaseClaimOutsideLease).toHaveBeenCalledWith('id-a');
    });

    it('does not release a claim of a board whose write failed on its own data: that failure is recorded', async () => {
      const { store, refresher } = setup([due('a')]);
      store.writeBoardRead.mockRejectedValueOnce(
        rawQueryError('22021', 'invalid byte sequence'),
      );

      await refresher.runSite('greenhouse', options());

      expect(store.releaseClaimOutsideLease).not.toHaveBeenCalled();
      expect(store.writeBoardFailure).toHaveBeenCalled();
    });

    it('tells a connection error before any statement from a dropped connection and an expired transaction', () => {
      const notStarted = transactionError(
        'Unable to start a transaction in the given time.',
      );
      const commitExpired = transactionError(
        'Transaction already closed: A commit cannot be executed on an expired transaction. The timeout for this transaction was 30000 ms, however 30041 ms passed since the start of the transaction. Consider increasing the interactive transaction timeout or doing less work in the transaction.',
      );
      const errors = [
        unreachableError(),
        poolTimeoutError(),
        notStarted,
        unreachableAtTransactionStart(),
        droppedConnectionError(),
        expiredTransaction(),
        commitExpired,
        rawQueryError('22P02', 'invalid input syntax'),
        new BoardLeaseLostError(),
      ];

      expect(errors.map(isConnectionWriteError)).toEqual([
        true,
        true,
        true,
        true,
        false,
        false,
        false,
        false,
        false,
      ]);
      expect(errors.map(isExpiredTransactionError)).toEqual([
        false,
        false,
        false,
        false,
        false,
        true,
        true,
        false,
        false,
      ]);
    });
  });

  it('starts no board past the stop time', async () => {
    const { reader, store, refresher } = setup([due('a'), due('b'), due('c')]);
    const stopAt = new Date(T0 + 10 * MIN);
    reader.readBoard.mockImplementation(() => {
      jest.setSystemTime(Date.now() + 6 * MIN);
      return Promise.resolve(OK);
    });

    const summary = await refresher.runSite('greenhouse', { stopAt });

    expect(reader.readBoard).toHaveBeenCalledTimes(2);
    expect(store.writeBoardRead).toHaveBeenCalledTimes(2);
    expect(summary.ended).toBe('stop time reached');
    expect(store.finishSite).toHaveBeenCalledTimes(1);
    expect(logged(mockLog).at(-1)).toMatch(/\(pass stop time reached\)$/);
  });

  it('releases the claim outside the lease guard when the guarded release finds the lease lost', async () => {
    const { store, reader, refresher } = setup([due('a')]);
    const controller = new AbortController();
    reader.readBoard.mockImplementationOnce(() => {
      controller.abort();
      return Promise.reject(
        new JobProviderError('greenhouse', 'timeout', 'aborted'),
      );
    });
    store.releaseClaim.mockRejectedValueOnce(new BoardLeaseLostError());

    await refresher.runSite(
      'greenhouse',
      options(20 * HOUR, controller.signal),
    );

    expect(store.releaseClaimOutsideLease).toHaveBeenCalledWith('id-a');
  });

  it('stops on abort: releases the board in flight and writes nothing more', async () => {
    const { store, reader, refresher } = setup([due('a'), due('b')]);
    const controller = new AbortController();
    reader.readBoard.mockImplementationOnce(() => {
      controller.abort();
      return Promise.reject(
        new JobProviderError('greenhouse', 'timeout', 'aborted'),
      );
    });

    const summary = await refresher.runSite(
      'greenhouse',
      options(20 * HOUR, controller.signal),
    );

    expect(store.releaseClaim).toHaveBeenCalledWith(expect.anything(), 'id-a');
    expect(store.writeBoardFailure).not.toHaveBeenCalled();
    expect(store.writeBoardRead).not.toHaveBeenCalled();
    expect(store.finishSite).not.toHaveBeenCalled();
    expect(store.pruneClosed).not.toHaveBeenCalled();
    expect(summary.ended).toBe('stopped');
  });

  describe('the description backlog', () => {
    function withDescriptions() {
      const parts = setup([]);
      parts.reader.readDescription = jest.fn((job: DescriptionTarget) =>
        Promise.resolve({
          description: `Text of ${job.externalId}`,
          url: `https://jobs.example/${job.externalId}`,
        }),
      );
      return parts;
    }

    it('fetches batches until none is left, writing each, and parks failed ones', async () => {
      const { tx, store, reader, refresher } = withDescriptions();
      store.nextDescriptionBatch
        .mockResolvedValueOnce([target('1'), target('2')])
        .mockResolvedValueOnce([target('3')])
        .mockResolvedValueOnce([]);
      reader.readDescription!.mockRejectedValueOnce(
        new JobProviderError('smartrecruiters', 'http', 'HTTP 404', {
          status: 404,
        }),
      );

      const summary = await refresher.runSite('greenhouse', options());

      expect(store.nextDescriptionBatch).toHaveBeenCalledWith(
        'greenhouse',
        new Date(T0 - 30 * 24 * HOUR),
        20,
        undefined,
      );
      expect(store.writeDescriptions.mock.calls).toEqual([
        [
          tx,
          [
            { id: 'row-1', failed: true },
            {
              id: 'row-2',
              description: 'Text of 2',
              url: 'https://jobs.example/2',
            },
          ],
        ],
        [
          tx,
          [
            {
              id: 'row-3',
              description: 'Text of 3',
              url: 'https://jobs.example/3',
            },
          ],
        ],
      ]);
      expect(summary).toMatchObject({
        descriptions: 2,
        descriptionFailures: 1,
      });
    });

    it('pauses for a throttle and reads the same posting again', async () => {
      const { store, reader, refresher } = withDescriptions();
      store.nextDescriptionBatch
        .mockResolvedValueOnce([target('1')])
        .mockResolvedValueOnce([]);
      reader.readDescription!.mockRejectedValueOnce(throttle());

      await refresher.runSite('greenhouse', options());

      expect(refresher.sleeps).toEqual([MIN]);
      expect(reader.readDescription).toHaveBeenCalledTimes(2);
      expect(store.writeDescriptions.mock.calls[0][1]).toEqual([
        {
          id: 'row-1',
          description: 'Text of 1',
          url: 'https://jobs.example/1',
        },
      ]);
    });

    it('writes what it fetched when the stop time comes', async () => {
      const { store, reader, refresher } = withDescriptions();
      store.nextDescriptionBatch.mockResolvedValue([
        target('1'),
        target('2'),
        target('3'),
      ]);
      reader.readDescription!.mockImplementation((job: DescriptionTarget) => {
        jest.setSystemTime(Date.now() + 6 * MIN);
        return Promise.resolve({ description: job.externalId });
      });

      const summary = await refresher.runSite('greenhouse', {
        stopAt: new Date(T0 + 10 * MIN),
      });

      expect(reader.readDescription).toHaveBeenCalledTimes(2);
      expect(store.writeDescriptions.mock.calls[0][1]).toHaveLength(2);
      expect(summary.ended).toBe('stop time reached');
    });

    describe('a batch write that fails', () => {
      const text = (id: string) => ({
        id: `row-${id}`,
        description: `Text of ${id}`,
        url: `https://jobs.example/${id}`,
      });
      const dataError = rawQueryError(
        '22P02',
        'ERROR: invalid input syntax for type json',
      );

      it('on its data: writes the jobs one at a time, parks the one whose own write fails, and carries on', async () => {
        const { store, refresher } = withDescriptions();
        store.nextDescriptionBatch
          .mockResolvedValueOnce([target('1'), target('2'), target('3')])
          .mockResolvedValueOnce([target('4')])
          .mockResolvedValueOnce([]);
        store.writeDescriptions.mockImplementation(
          (_tx: unknown, outcomes: DescriptionOutcome[]) =>
            outcomes.some(
              (outcome) => outcome.id === 'row-2' && 'description' in outcome,
            )
              ? Promise.reject(dataError)
              : Promise.resolve(),
        );

        const summary = await refresher.runSite('greenhouse', options());

        expect(
          store.writeDescriptions.mock.calls.map(([, outcomes]) => outcomes),
        ).toEqual([
          [text('1'), text('2'), text('3')],
          [text('1')],
          [text('2')],
          [{ id: 'row-2', failed: true }],
          [text('3')],
          [text('4')],
        ]);
        expect(logged(mockWarn)).toEqual([
          'Board index greenhouse: could not write the description of job 2 on board "acme": Raw query failed. Code: `22P02`. Message: `ERROR: invalid input syntax for type json`; parked until the board\'s next list read',
        ]);
        expect(summary).toMatchObject({ ended: 'finished', descriptions: 4 });
        expect(store.finishSite).toHaveBeenCalledTimes(1);
      });

      it('on a lost lease: ends the pass at once', async () => {
        const { store, refresher } = withDescriptions();
        store.nextDescriptionBatch.mockResolvedValueOnce([target('1')]);
        store.writeDescriptions.mockRejectedValue(new BoardLeaseLostError());

        await expect(
          refresher.runSite('greenhouse', options()),
        ).rejects.toBeInstanceOf(BoardLeaseLostError);
        expect(store.writeDescriptions).toHaveBeenCalledTimes(1);
      });

      it('on the database itself: ends the pass at once', async () => {
        const { store, refresher } = withDescriptions();
        const down = unreachableError();
        store.nextDescriptionBatch.mockResolvedValueOnce([
          target('1'),
          target('2'),
        ]);
        store.writeDescriptions.mockRejectedValue(down);

        await expect(refresher.runSite('greenhouse', options())).rejects.toBe(
          down,
        );
        expect(
          store.writeDescriptions.mock.calls.map(([, outcomes]) => outcomes),
        ).toEqual([[text('1'), text('2')]]);
        expect(store.finishSite).not.toHaveBeenCalled();
      });

      it('on the connection in a single write: does not park the job, and ends the pass', async () => {
        const { store, refresher } = withDescriptions();
        const noConnection = poolTimeoutError();
        store.nextDescriptionBatch.mockResolvedValueOnce([
          target('1'),
          target('2'),
        ]);
        store.writeDescriptions
          .mockRejectedValueOnce(dataError)
          .mockRejectedValueOnce(noConnection)
          .mockResolvedValue(undefined);

        await expect(refresher.runSite('greenhouse', options())).rejects.toBe(
          noConnection,
        );
        expect(
          store.writeDescriptions.mock.calls.map(([, outcomes]) => outcomes),
        ).toEqual([[text('1'), text('2')], [text('1')]]);
        expect(mockWarn).not.toHaveBeenCalled();
        expect(store.finishSite).not.toHaveBeenCalled();
      });

      it('past its transaction timeout: writes the jobs one at a time, parks the one whose own write times out, and carries on', async () => {
        const { store, refresher } = withDescriptions();
        store.nextDescriptionBatch
          .mockResolvedValueOnce([target('1'), target('2')])
          .mockResolvedValueOnce([]);
        store.writeDescriptions
          .mockRejectedValueOnce(expiredTransaction())
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(expiredTransaction())
          .mockResolvedValue(undefined);

        const summary = await refresher.runSite('greenhouse', options());

        expect(
          store.writeDescriptions.mock.calls.map(([, outcomes]) => outcomes),
        ).toEqual([
          [text('1'), text('2')],
          [text('1')],
          [text('2')],
          [{ id: 'row-2', failed: true }],
        ]);
        expect(summary.ended).toBe('finished');
        expect(store.finishSite).toHaveBeenCalledTimes(1);
      });
    });

    describe('isDataWriteError', () => {
      it('is true only for a data exception or a bound value Prisma refuses', () => {
        const validation = new Prisma.PrismaClientValidationError(
          'Invalid value for argument `parameters`: unexpected end of hex escape',
          { clientVersion: '7.10.1' },
        );
        expect(
          [
            rawQueryError('22P02', 'invalid input syntax'),
            rawQueryError('22021', 'invalid byte sequence'),
            rawQueryError('22003', 'out of range'),
            validation,
          ].map(isDataWriteError),
        ).toEqual([true, true, true, true]);
        expect(
          [
            unreachableError(),
            droppedConnectionError(),
            poolTimeoutError(),
            requestError('P2028'),
            rawQueryError('40P01', 'deadlock detected'),
            rawQueryError('57014', 'canceling statement'),
            rawQueryError('08006', 'connection failure'),
            unreachableAtTransactionStart(),
            new BoardLeaseLostError(),
            new Error('invalid input syntax'),
          ].map(isDataWriteError),
        ).toEqual(Array(10).fill(false));
      });
    });

    describe('isLockConflictError', () => {
      it('is true only for a deadlock or a serialization failure', () => {
        expect(
          [
            rawQueryError('40P01', 'deadlock detected'),
            rawQueryError('40001', 'could not serialize access'),
            requestError('P2034'),
          ].map(isLockConflictError),
        ).toEqual([true, true, true]);
        expect(
          [
            rawQueryError('22P02', 'invalid input syntax'),
            rawQueryError('55P03', 'lock not available'),
            requestError('P2010'),
            unreachableError(),
            requestError('P2028'),
            new Error('deadlock detected'),
          ].map(isLockConflictError),
        ).toEqual(Array(6).fill(false));
      });
    });

    it('is skipped by a reader whose list carries every text', async () => {
      const { store, refresher } = setup([]);

      await refresher.runSite('greenhouse', options());

      expect(store.nextDescriptionBatch).not.toHaveBeenCalled();
    });

    describe('the warm latch in the middle of the pass', () => {
      it('is tried once the recent jobs are done; a site it warms is swept of orphans before the older texts', async () => {
        const { tx, store, reader, refresher } = withDescriptions();
        store.nextDescriptionBatch
          .mockResolvedValueOnce([target('1')])
          .mockResolvedValueOnce([target('2', false), target('3', false)])
          .mockResolvedValueOnce([target('4', false)])
          .mockResolvedValueOnce([]);
        store.markWarm.mockResolvedValueOnce({
          warmAt: new Date(T0),
          warmedNow: true,
        });
        store.closeOrphans
          .mockResolvedValueOnce({ closed: 3, lastId: 'p-3' })
          .mockResolvedValue({ closed: 0, lastId: null });
        store.finishSite.mockResolvedValue({
          warmAt: new Date(T0),
          warmedNow: false,
        });

        const summary = await refresher.runSite('greenhouse', options());

        expect(store.markWarm.mock.calls).toEqual([
          [tx, 'greenhouse', new Date(T0 - 30 * 24 * HOUR)],
        ]);
        const described = (externalId: string) =>
          reader.readDescription!.mock.invocationCallOrder[
            reader.readDescription!.mock.calls.findIndex(
              ([job]) => (job as DescriptionTarget).externalId === externalId,
            )
          ];
        expect(store.markWarm.mock.invocationCallOrder[0]).toBeGreaterThan(
          described('1'),
        );
        expect(store.closeOrphans.mock.invocationCallOrder[0]).toBeGreaterThan(
          store.markWarm.mock.invocationCallOrder[0],
        );
        expect(store.closeOrphans.mock.invocationCallOrder[1]).toBeLessThan(
          described('2'),
        );
        expect(
          logged(mockLog).filter((line) => line.includes('is warm')),
        ).toEqual([
          'Board index greenhouse is warm: every starter and crawl board was read and every recent job described',
        ]);
        expect(logged(mockLog)).toContain(
          'Board index greenhouse: 3 postings no board lists closed',
        );
        expect(summary).toMatchObject({
          ended: 'finished',
          descriptions: 4,
          warmAt: new Date(T0),
        });
        expect(store.finishSite).toHaveBeenCalledTimes(1);
      });

      it('carries on when a sweep batch loses a lock conflict, and sweeps again at the end', async () => {
        const { store, reader, refresher } = withDescriptions();
        store.nextDescriptionBatch
          .mockResolvedValueOnce([target('1', false)])
          .mockResolvedValueOnce([]);
        store.markWarm.mockResolvedValueOnce({
          warmAt: new Date(T0),
          warmedNow: true,
        });
        store.finishSite.mockResolvedValue({
          warmAt: new Date(T0),
          warmedNow: false,
        });
        store.closeOrphans
          .mockRejectedValueOnce(
            rawQueryError('40P01', 'ERROR: deadlock detected'),
          )
          .mockResolvedValue({ closed: 0, lastId: null });

        const summary = await refresher.runSite('greenhouse', options());

        expect(logged(mockWarn)).toEqual([
          'Board index greenhouse: the orphan sweep stopped: Raw query failed. Code: `40P01`. Message: `ERROR: deadlock detected`; the end of the pass sweeps again',
        ]);
        expect(reader.readDescription).toHaveBeenCalledTimes(1);
        expect(store.closeOrphans).toHaveBeenCalledTimes(2);
        expect(store.pruneClosed).toHaveBeenCalled();
        expect(summary).toMatchObject({ ended: 'finished', descriptions: 1 });
      });

      it('neither logs nor sweeps for a site warm already', async () => {
        const { store, refresher } = withDescriptions();
        store.nextDescriptionBatch
          .mockResolvedValueOnce([target('1', false)])
          .mockResolvedValueOnce([]);
        store.markWarm.mockResolvedValueOnce({
          warmAt: new Date(T0 - HOUR),
          warmedNow: false,
        });

        await refresher.runSite('greenhouse', options());

        expect(store.markWarm).toHaveBeenCalledTimes(1);
        expect(store.closeOrphans).not.toHaveBeenCalled();
        expect(logged(mockLog).some((line) => line.includes('is warm'))).toBe(
          false,
        );
      });

      it('writes nothing more once the pass is aborted while the latch is written', async () => {
        const { store, reader, refresher } = withDescriptions();
        const controller = new AbortController();
        store.nextDescriptionBatch.mockResolvedValue([target('1', false)]);
        store.markWarm.mockImplementationOnce(() => {
          controller.abort();
          return Promise.resolve({ warmAt: new Date(T0), warmedNow: true });
        });

        const summary = await refresher.runSite(
          'greenhouse',
          options(20 * HOUR, controller.signal),
        );

        expect(store.closeOrphans).not.toHaveBeenCalled();
        expect(reader.readDescription).not.toHaveBeenCalled();
        expect(store.writeDescriptions).not.toHaveBeenCalled();
        expect(store.finishSite).not.toHaveBeenCalled();
        expect(summary.ended).toBe('stopped');
      });

      it('carries on without a sweep when the site is not ready yet, and is not tried again', async () => {
        const { store, reader, refresher } = withDescriptions();
        store.nextDescriptionBatch
          .mockResolvedValueOnce([target('1', false)])
          .mockResolvedValueOnce([target('2', false)])
          .mockResolvedValueOnce([]);

        await refresher.runSite('greenhouse', options());

        expect(store.markWarm).toHaveBeenCalledTimes(1);
        expect(store.closeOrphans).not.toHaveBeenCalled();
        expect(reader.readDescription).toHaveBeenCalledTimes(2);
      });

      it('is not tried while recent jobs are left, nor by the dry run', async () => {
        const { store, refresher } = withDescriptions();
        store.nextDescriptionBatch
          .mockResolvedValueOnce([target('1'), target('2', false)])
          .mockResolvedValueOnce([]);

        await refresher.runSite('greenhouse', options());
        expect(store.markWarm).not.toHaveBeenCalled();

        store.boardBySlug.mockResolvedValue({
          id: 'id-a',
          slug: 'acme',
          status: 'active',
        });
        store.nextDescriptionBatch
          .mockResolvedValueOnce([target('3', false)])
          .mockResolvedValueOnce([]);
        await refresher.refreshBoard('greenhouse', 'acme', options());
        expect(store.markWarm).not.toHaveBeenCalled();
      });
    });
  });

  it('logs once when the site turns warm', async () => {
    const { store, refresher } = setup([]);
    store.finishSite.mockResolvedValueOnce({
      warmAt: new Date(T0),
      warmedNow: true,
    });

    const summary = await refresher.runSite('greenhouse', options());

    expect(summary.warmAt).toEqual(new Date(T0));
    expect(logged(mockLog)).toContain(
      'Board index greenhouse is warm: every starter and crawl board was read and every recent job described',
    );
  });

  describe('runSites', () => {
    it('runs the sites in parallel', async () => {
      const { refresher } = setup([due('a')]);
      const lever = {
        site: 'lever' as const,
        usage: { requests: 0, bytes: 0 },
        readBoard: jest.fn().mockResolvedValue(OK),
      };
      refresher.readersBySite.lever = lever;

      const summaries = await refresher.runSites(
        ['greenhouse', 'lever'],
        options(),
      );

      expect(summaries.map((summary) => summary.site)).toEqual([
        'greenhouse',
        'lever',
      ]);
    });

    it('stops every site once one loses the lease, then throws it', async () => {
      const { store, reader, refresher } = setup([due('a'), due('b')]);
      let leverSignal: AbortSignal | undefined;
      const lever = {
        site: 'lever' as const,
        usage: { requests: 0, bytes: 0 },
        readBoard: jest.fn(
          (_board: unknown, _stored: unknown, signal: AbortSignal) => {
            leverSignal = signal;
            return new Promise((_resolve, reject) =>
              signal.addEventListener('abort', () =>
                reject(new JobProviderError('lever', 'timeout', 'aborted')),
              ),
            );
          },
        ),
      };
      refresher.readersBySite.lever = lever as unknown as BoardReader;
      store.writeBoardRead.mockRejectedValueOnce(new BoardLeaseLostError());

      await expect(
        refresher.runSites(['greenhouse', 'lever'], options()),
      ).rejects.toBeInstanceOf(BoardLeaseLostError);

      expect(leverSignal?.aborted).toBe(true);
      expect(reader.readBoard).toHaveBeenCalledTimes(1);
    });
  });

  describe('refreshBoard (dry run)', () => {
    it('reads one board by the slug given, adding it when unknown, then its descriptions', async () => {
      const { registry, store, reader, refresher } = setup();
      reader.readDescription = jest.fn().mockResolvedValue({
        description: 'Text',
      });
      store.boardBySlug.mockResolvedValueOnce(undefined).mockResolvedValueOnce({
        id: 'id-new',
        slug: 'gitlab',
        status: 'pending',
      });
      store.nextDescriptionBatch
        .mockResolvedValueOnce([target('1')])
        .mockResolvedValueOnce([]);

      const report = await refresher.refreshBoard(
        'greenhouse',
        'GitLab',
        options(),
      );

      expect(registry.addBoards).toHaveBeenCalledWith(
        expect.anything(),
        'greenhouse',
        [
          {
            slug: 'GitLab',
            origin: 'link',
            companyName: 'GitLab',
            companyNameSource: 'slug',
          },
        ],
      );
      expect(reader.readBoard.mock.calls[0][0]).toEqual({
        id: 'id-new',
        slug: 'GitLab',
        status: 'pending',
      });
      expect(store.nextDescriptionBatch).toHaveBeenCalledWith(
        'greenhouse',
        expect.any(Date),
        20,
        'id-new',
      );
      expect(report).toMatchObject({
        status: 'active',
        jobs: 3,
        recent: 1,
        descriptions: 1,
        requests: 1,
        bytes: 250_000_000,
      });
    });

    it('reads only the list when asked to', async () => {
      const { store, reader, refresher } = setup();
      reader.readDescription = jest.fn();
      store.boardBySlug.mockResolvedValue({
        id: 'id-b',
        slug: 'boschgroup',
        status: 'active',
      });

      await refresher.refreshBoard('greenhouse', 'boschgroup', {
        ...options(),
        listsOnly: true,
      });

      expect(store.nextDescriptionBatch).not.toHaveBeenCalled();
    });
  });

  it.each([
    [12_000, '12 s'],
    [7 * MIN, '7 min'],
    [3 * HOUR + 4 * MIN, '3 h 4 min'],
  ])('formats %p ms as %p', (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});
