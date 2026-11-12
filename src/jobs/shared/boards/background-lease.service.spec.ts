import type { PrismaService } from '../../../database/prisma.service';
import { RUN_WRITE_TX_TIMEOUT_MS } from '../../dashboard/runs/run-lease';
import {
  BackgroundLeaseService,
  BOARD_INDEX_LEASE,
  BOARD_JOB_STOP_AFTER_MS,
  BOARD_LEASE_POLL_MS,
  BOARD_LEASE_WAIT_MS,
  BoardLeaseLostError,
  pause,
} from './background-lease.service';

const mockLog = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: mockLog,
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

const T0 = new Date('2026-10-20T06:00:00.000Z');
const HOUR = 60 * 60 * 1000;

/** The SQL text (parameters as `$`) and values of a tagged-template call. */
function sqlOf(call: unknown[]): { text: string; values: unknown[] } {
  const [strings, ...values] = call as [TemplateStringsArray, ...unknown[]];
  return { text: strings.join('$').replace(/\s+/g, ' '), values };
}

function setup() {
  const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(
      (fn: (client: typeof tx) => Promise<unknown>, _options?: unknown) =>
        fn(tx),
    ),
  };
  const lease = new BackgroundLeaseService(prisma as unknown as PrismaService);
  return { prisma, tx, lease };
}

describe('BackgroundLeaseService', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('gives every process its own holder id', () => {
    const a = setup().lease;
    const b = setup().lease;
    expect(a.holder).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.holder).not.toBe(b.holder);
  });

  describe('acquire', () => {
    it('takes a free or expired lease and returns the run start and stop time', async () => {
      const { prisma, lease } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([{ run_started_at: T0 }]);

      const grant = await lease.acquire('execution-1');

      expect(grant).toEqual({
        runStartedAt: T0,
        stopAt: new Date(T0.getTime() + 22 * HOUR),
      });
      const { text, values } = sqlOf(prisma.$queryRaw.mock.calls[0]);
      expect(values).toEqual(
        expect.arrayContaining([
          BOARD_INDEX_LEASE,
          lease.holder,
          'execution-1',
        ]),
      );
      // Taken over only once the holder's lease ran out, on the DB clock.
      expect(text).toContain(
        'ON CONFLICT (name) DO UPDATE SET holder = EXCLUDED.holder',
      );
      expect(text).toContain('WHERE background_leases.expires_at <= now()');
      expect(text).toContain('make_interval(secs => $)');
      expect(values).toContain(60);
    });

    it('returns null while another holder has a live lease (holder mismatch)', async () => {
      const { prisma, lease } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([]);
      await expect(lease.acquire('execution-1')).resolves.toBeNull();
    });

    it('keeps the first attempt start for the same run key, so a retry stops at the same time', async () => {
      const first = setup();
      first.prisma.$queryRaw.mockResolvedValueOnce([{ run_started_at: T0 }]);
      const firstGrant = await first.lease.acquire('execution-1');

      // The retry, a new process 20 hours later: the stored start comes back.
      const retry = setup();
      retry.prisma.$queryRaw.mockResolvedValueOnce([{ run_started_at: T0 }]);
      const retryGrant = await retry.lease.acquire('execution-1');

      expect(retryGrant?.stopAt).toEqual(firstGrant?.stopAt);
      expect(retryGrant?.stopAt).toEqual(
        new Date(T0.getTime() + BOARD_JOB_STOP_AFTER_MS),
      );
      const { text, values } = sqlOf(retry.prisma.$queryRaw.mock.calls[0]);
      expect(values).toContain('execution-1');
      expect(text).toContain(
        'run_started_at = CASE WHEN background_leases.run_key = EXCLUDED.run_key THEN background_leases.run_started_at ELSE EXCLUDED.run_started_at END',
      );
    });
  });

  describe('waitToAcquire', () => {
    it('takes over a crashed attempt lease once it expires, within the wait', async () => {
      jest.useFakeTimers({ now: T0 });
      const { prisma, lease } = setup();
      // Held for the first 60 s (a crashed attempt), then free.
      prisma.$queryRaw.mockImplementation(() =>
        Promise.resolve(
          Date.now() - T0.getTime() >= 60_000 ? [{ run_started_at: T0 }] : [],
        ),
      );

      let grant: unknown;
      void lease.waitToAcquire('execution-1').then((value) => {
        grant = value;
      });
      await jest.advanceTimersByTimeAsync(55_000);
      expect(grant).toBeUndefined();
      await jest.advanceTimersByTimeAsync(BOARD_LEASE_POLL_MS);

      expect(grant).toEqual(expect.objectContaining({ runStartedAt: T0 }));
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(
        60_000 / BOARD_LEASE_POLL_MS + 1,
      );
    });

    it('gives up after the wait while the lease stays held', async () => {
      jest.useFakeTimers({ now: T0 });
      const { prisma, lease } = setup();

      let grant: unknown;
      void lease.waitToAcquire('execution-1').then((value) => {
        grant = value;
      });
      await jest.advanceTimersByTimeAsync(BOARD_LEASE_WAIT_MS - 1);
      expect(grant).toBeUndefined();
      await jest.advanceTimersByTimeAsync(1);

      expect(grant).toBeNull();
      expect(BOARD_LEASE_WAIT_MS).toBe(90_000);
      expect(mockLog).toHaveBeenCalledTimes(1);
      expect(mockLog).toHaveBeenCalledWith(
        'The board index lease is held by another run; waiting up to 90 s for it',
      );
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(
        BOARD_LEASE_WAIT_MS / BOARD_LEASE_POLL_MS + 1,
      );
    });

    it('stops waiting when the signal aborts', async () => {
      jest.useFakeTimers({ now: T0 });
      const { prisma, lease } = setup();
      const controller = new AbortController();

      let grant: unknown;
      void lease
        .waitToAcquire('execution-1', controller.signal)
        .then((value) => {
          grant = value;
        });
      await jest.advanceTimersByTimeAsync(7_000);
      controller.abort();
      await jest.advanceTimersByTimeAsync(0);

      expect(grant).toBeNull();
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    });
  });

  describe('renew', () => {
    it('extends only a live lease of this holder and reports the rows updated', async () => {
      const { prisma, lease } = setup();
      prisma.$executeRaw.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

      await expect(lease.renew()).resolves.toBe(1);
      await expect(lease.renew()).resolves.toBe(0);

      const { text, values } = sqlOf(prisma.$executeRaw.mock.calls[0]);
      expect(text).toContain(
        'WHERE name = $ AND holder = $ AND expires_at > now()',
      );
      expect(values).toEqual(
        expect.arrayContaining([BOARD_INDEX_LEASE, lease.holder]),
      );
    });
  });

  describe('guard', () => {
    it('extends the lease inside the transaction', async () => {
      const { prisma, tx, lease } = setup();
      await expect(lease.guard(tx as never)).resolves.toBeUndefined();
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      const { text } = sqlOf(tx.$executeRaw.mock.calls[0]);
      expect(text).toContain('AND holder = $ AND expires_at > now()');
    });

    it('throws BoardLeaseLostError once another holder took over or the lease expired', async () => {
      const { tx, lease } = setup();
      tx.$executeRaw.mockResolvedValueOnce(0);
      await expect(lease.guard(tx as never)).rejects.toBeInstanceOf(
        BoardLeaseLostError,
      );
    });
  });

  describe('guardedTransaction', () => {
    it('runs the guard first, then the work, in one transaction', async () => {
      const { prisma, tx, lease } = setup();
      const work = jest.fn().mockResolvedValue('done');

      await expect(lease.guardedTransaction(work)).resolves.toBe('done');

      expect(work).toHaveBeenCalledWith(tx);
      expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        work.mock.invocationCallOrder[0],
      );
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        timeout: RUN_WRITE_TX_TIMEOUT_MS,
      });
    });

    it('does not run the work once the lease is lost', async () => {
      const { tx, lease } = setup();
      tx.$executeRaw.mockResolvedValueOnce(0);
      const work = jest.fn();

      await expect(lease.guardedTransaction(work)).rejects.toBeInstanceOf(
        BoardLeaseLostError,
      );
      expect(work).not.toHaveBeenCalled();
    });
  });

  describe('release', () => {
    it("expires this holder's lease and keeps the run key and start", async () => {
      const { prisma, lease } = setup();
      await lease.release();
      const { text, values } = sqlOf(prisma.$executeRaw.mock.calls[0]);
      // Truncated: rounded to the column's milliseconds it could be stored after now()
      expect(text).toContain(
        "SET expires_at = date_trunc('milliseconds', now())",
      );
      expect(text).toContain('WHERE name = $ AND holder = $');
      expect(text).not.toMatch(/DELETE|run_key|run_started_at/);
      expect(values).toEqual([BOARD_INDEX_LEASE, lease.holder]);
    });
  });

  describe('pause', () => {
    it('resolves at once when the signal has already aborted', async () => {
      jest.useFakeTimers({ now: T0 });
      const controller = new AbortController();
      controller.abort();

      let resolved = false;
      void pause(5_000, controller.signal).then(() => {
        resolved = true;
      });
      await Promise.resolve();

      expect(resolved).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});
