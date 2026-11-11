import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import {
  RUN_LEASE_MS,
  RUN_WRITE_TX_TIMEOUT_MS,
} from '../../dashboard/runs/run-lease';

/** Name of the board index job's lease in `background_leases`. */
export const BOARD_INDEX_LEASE = 'board-index';

/**
 * How long the lease lasts after it is taken, renewed or used by a write
 * (the run leases' {@link RUN_LEASE_MS}, 60 s).
 */
export const BOARD_LEASE_MS = RUN_LEASE_MS;

/**
 * How long a starting run waits for a lease another run holds: longer than
 * a crashed attempt's {@link BOARD_LEASE_MS}, so Cloud Run's retry gets
 * the lease that attempt left behind.
 */
export const BOARD_LEASE_WAIT_MS = 90_000;

/** Pause between two tries while waiting for the lease. */
export const BOARD_LEASE_POLL_MS = 5_000;

/**
 * How long after the first attempt's start a run stops starting new work
 * (22 hours): before the next daily run and inside the 24-hour task
 * timeout, for its retry too.
 */
export const BOARD_JOB_STOP_AFTER_MS = 22 * 60 * 60 * 1000;

/** A lease taken by {@link BackgroundLeaseService.acquire}. */
export interface LeaseGrant {
  /**
   * When the run's first attempt took the lease: kept by every later
   * attempt with the same run key.
   */
  runStartedAt: Date;
  /** {@link runStartedAt} plus {@link BOARD_JOB_STOP_AFTER_MS}. */
  stopAt: Date;
}

/**
 * Thrown by a guarded write once this process no longer holds the lease
 * (it expired, or another run took it over); the write is rolled back.
 */
export class BoardLeaseLostError extends Error {
  constructor() {
    super('The board index lease is no longer held by this run');
    this.name = 'BoardLeaseLostError';
  }
}

/**
 * The board index job's lease: one run at a time across processes, so a
 * second execution, or a retry while the first attempt still lives, does
 * nothing.
 *
 * One row of `background_leases` ({@link BOARD_INDEX_LEASE}); the holder
 * is a random UUID per process. Times are the database's `now()`, so the
 * clocks of the processes never matter. Taking the lease succeeds only
 * when it is free or expired. The row also keeps the run key (Cloud Run's
 * `CLOUD_RUN_EXECUTION`, the same for every attempt of one execution) and
 * the first attempt's start: an attempt with the same run key keeps that
 * start, so a retry stops at the same time ({@link LeaseGrant.stopAt}).
 *
 * Every write transaction of the job starts with {@link guard}, which
 * renews the lease only while this process holds it and throws
 * {@link BoardLeaseLostError} otherwise, so a run that lost the lease can
 * never write after another took over. No advisory lock: a pass lasts
 * hours on pooled connections.
 */
@Injectable()
export class BackgroundLeaseService {
  /** This process's holder id. */
  readonly holder = randomUUID();
  /** The lease's row name; another name only in tests. */
  protected readonly leaseName: string = BOARD_INDEX_LEASE;
  private readonly logger = new LoggerService(BackgroundLeaseService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Takes the lease when it is free or expired.
   *
   * @param runKey - The same for every attempt of one run
   * @returns The grant, or null while another holder's lease is live
   */
  async acquire(runKey: string): Promise<LeaseGrant | null> {
    const rows = await this.prisma.$queryRaw<Array<{ run_started_at: Date }>>`
      INSERT INTO "user_content"."background_leases"
        (name, holder, expires_at, run_key, run_started_at, updated_at)
      VALUES (
        ${this.leaseName}, ${this.holder},
        now() + make_interval(secs => ${BOARD_LEASE_MS / 1000}),
        ${runKey}, now(), now() AT TIME ZONE 'UTC'
      )
      ON CONFLICT (name) DO UPDATE SET
        holder = EXCLUDED.holder,
        expires_at = EXCLUDED.expires_at,
        run_started_at = CASE
          WHEN background_leases.run_key = EXCLUDED.run_key
            THEN background_leases.run_started_at
          ELSE EXCLUDED.run_started_at
        END,
        run_key = EXCLUDED.run_key,
        updated_at = EXCLUDED.updated_at
      WHERE background_leases.expires_at <= now()
      RETURNING run_started_at
    `;
    if (rows.length === 0) {
      return null;
    }
    const runStartedAt = rows[0].run_started_at;
    return {
      runStartedAt,
      stopAt: new Date(runStartedAt.getTime() + BOARD_JOB_STOP_AFTER_MS),
    };
  }

  /**
   * {@link acquire}, tried every {@link BOARD_LEASE_POLL_MS} for up to
   * `waitMs` while another run holds the lease (logged once).
   *
   * @returns The grant, or null when the wait ended (or `signal` aborted)
   *   without it
   */
  async waitToAcquire(
    runKey: string,
    signal?: AbortSignal,
    waitMs: number = BOARD_LEASE_WAIT_MS,
  ): Promise<LeaseGrant | null> {
    const giveUpAt = Date.now() + waitMs;
    let grant = await this.acquire(runKey);
    if (grant) {
      return grant;
    }
    this.logger.log(
      `The board index lease is held by another run; waiting up to ${Math.round(waitMs / 1000)} s for it`,
    );
    while (!signal?.aborted && Date.now() < giveUpAt) {
      await pause(Math.min(BOARD_LEASE_POLL_MS, giveUpAt - Date.now()), signal);
      if (signal?.aborted) {
        break;
      }
      grant = await this.acquire(runKey);
      if (grant) {
        return grant;
      }
    }
    return null;
  }

  /**
   * Extends the lease by {@link BOARD_LEASE_MS} while this process holds
   * it (the heartbeat's renewal).
   *
   * @returns 1, or 0 when the lease expired or another holder has it
   */
  renew(): Promise<number> {
    return this.extend(this.prisma);
  }

  /**
   * The first statement of every write transaction: extends the lease
   * inside `tx`, which also locks its row until `tx` ends.
   *
   * @throws BoardLeaseLostError when this process no longer holds the
   *   lease; the caller's transaction then rolls back
   */
  async guard(tx: Prisma.TransactionClient): Promise<void> {
    if ((await this.extend(tx)) === 0) {
      throw new BoardLeaseLostError();
    }
  }

  /**
   * Runs `fn` in one transaction that starts with {@link guard}, with the
   * run writes' {@link RUN_WRITE_TX_TIMEOUT_MS}.
   */
  guardedTransaction<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await this.guard(tx);
        return fn(tx);
      },
      { timeout: RUN_WRITE_TX_TIMEOUT_MS },
    );
  }

  /**
   * Gives the lease up when this process holds it: it expires now, and
   * keeps the run key and first start for a retry of the same run.
   * `expires_at` keeps milliseconds and Postgres rounds to them, so a plain
   * `now()` could be stored up to 0.5 ms later, and an {@link acquire}
   * right after would still find the lease live. Truncated, it never is.
   */
  async release(): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "user_content"."background_leases"
      SET expires_at = date_trunc('milliseconds', now()), updated_at = now() AT TIME ZONE 'UTC'
      WHERE name = ${this.leaseName} AND holder = ${this.holder}
    `;
  }

  private extend(
    client: Pick<Prisma.TransactionClient, '$executeRaw'>,
  ): Promise<number> {
    return client.$executeRaw`
      UPDATE "user_content"."background_leases"
      SET expires_at = now() + make_interval(secs => ${BOARD_LEASE_MS / 1000}),
          updated_at = now() AT TIME ZONE 'UTC'
      WHERE name = ${this.leaseName}
        AND holder = ${this.holder}
        AND expires_at > now()
    `;
  }
}

/**
 * Resolves after `ms`, or at once when `signal` aborts or has already
 * aborted (an abort listener added then would never fire).
 */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}
