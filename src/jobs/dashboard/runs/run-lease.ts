import { QUEUE_MAX_WAIT_MS } from '../core/jobs-dashboard.constants';
import { ACTIVE_RUN_STATUSES } from './dto/runs.dto';

/**
 * How long a search run's or a running match run's lease lasts after each
 * renewal. A run whose lease ran out (its worker's process died or
 * stalled) is marked `failed` with `INTERRUPTED` by the next read or start
 * of that user (or, for match runs, by the queue sweeper). A queued match
 * run holds no lease: it may wait behind its lane (see
 * {@link queuedLeaseExpiry}).
 */
export const RUN_LEASE_MS = 60_000;

/** How often a live worker renews its run's lease. */
export const RUN_HEARTBEAT_MS = 15_000;

/**
 * Timeout of the interactive transactions that write a run's results (at
 * most about 100 `user_job_states` rows; a match run writes one chunk of
 * at most 50 at a time), above Prisma's 5 s default.
 */
export const RUN_WRITE_TX_TIMEOUT_MS = 30_000;

/** When a lease taken or renewed at `now` expires. */
export function leaseExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + RUN_LEASE_MS);
}

/**
 * `lease_expires_at` of a match run queued at `now`: the end of its queue
 * TTL ({@link QUEUE_MAX_WAIT_MS}). This release reads the leases of
 * `running` match runs only ({@link leaseHeld},
 * {@link runningLeaseLapsed}). The value is for instances still on the
 * previous release during a rolling deploy: their recovery fails any
 * queued or running match run whose lease is missing or expired, and so
 * leaves a run waiting in the queue alone.
 */
export function queuedLeaseExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + QUEUE_MAX_WAIT_MS);
}

/**
 * `where` fragment (either run table): the run is `running` and its lease
 * has not expired at `now`, so the worker that claimed it still owns it.
 * Every progress write of a worker is guarded by an update with this
 * condition in the same transaction.
 */
export function leaseHeld(now: Date): {
  status: 'running';
  lease_expires_at: { gt: Date };
} {
  return { status: 'running', lease_expires_at: { gt: now } };
}

/**
 * `where` fragment of a search run (critic fix V6): the run is `queued` or
 * `running` and its lease is missing or expired at `now`, so no live
 * worker owns it.
 */
export function leaseLapsed(now: Date): {
  status: { in: string[] };
  OR: Array<{ lease_expires_at: null } | { lease_expires_at: { lt: Date } }>;
} {
  return {
    status: { in: [...ACTIVE_RUN_STATUSES] },
    OR: [{ lease_expires_at: null }, { lease_expires_at: { lt: now } }],
  };
}

/**
 * `where` fragment of a match run: the run is `running` and its lease is
 * missing or expired at `now`, so no live worker owns it. Queued match runs
 * hold no lease and are never matched: they wait to be claimed (an
 * amendment of critic fix V6; a 2-hour TTL cancels one that waits too
 * long).
 */
export function runningLeaseLapsed(now: Date): {
  status: 'running';
  OR: Array<{ lease_expires_at: null } | { lease_expires_at: { lt: Date } }>;
} {
  return {
    status: 'running',
    OR: [{ lease_expires_at: null }, { lease_expires_at: { lt: now } }],
  };
}

/** Thrown into a worker (as its abort reason) once it lost its run's lease. */
export class RunLeaseLostError extends Error {
  constructor(readonly runId: string) {
    super(`Run ${runId} is no longer owned by this worker`);
    this.name = 'RunLeaseLostError';
  }
}

/** A running lease renewal; see {@link startHeartbeat}. */
export interface Heartbeat {
  /** Stops renewing. Idempotent. */
  stop(): void;
}

/** Callbacks and timing of {@link startHeartbeat}. */
export interface HeartbeatOptions {
  /** Called once when a renewal updated no row; renewal has stopped. */
  onLost: () => void;
  /** Called with a renewal error; renewal goes on at the next tick. */
  onError?: (error: unknown) => void;
  /** Default {@link RUN_HEARTBEAT_MS}. */
  intervalMs?: number;
}

/**
 * Renews a run's lease every {@link RUN_HEARTBEAT_MS} while its worker is
 * alive.
 *
 * `renew` performs the guarded renewal (an update `where` {@link leaseHeld}
 * that sets `lease_expires_at` to {@link leaseExpiry}) and resolves to the
 * number of rows it updated. 0 rows means the run is no longer this
 * worker's (recovered as INTERRUPTED, or deleted): the heartbeat stops and
 * calls `onLost`, which aborts the worker. A renewal that throws (for
 * example a lost DB connection) is reported and retried at the next tick;
 * if it keeps failing the lease expires and the next renewal finds 0 rows.
 * Renewals never overlap.
 */
export function startHeartbeat(
  renew: () => Promise<number>,
  options: HeartbeatOptions,
): Heartbeat {
  let stopped = false;
  let renewing = false;

  const stop = (): void => {
    stopped = true;
    clearInterval(timer);
  };

  const timer = setInterval(() => {
    if (stopped || renewing) {
      return;
    }
    renewing = true;
    renew()
      .then((rows) => {
        if (rows === 0 && !stopped) {
          stop();
          options.onLost();
        }
      })
      .catch((error: unknown) => options.onError?.(error))
      .finally(() => {
        renewing = false;
      });
  }, options.intervalMs ?? RUN_HEARTBEAT_MS);
  // A heartbeat alone never keeps the process alive.
  timer.unref?.();

  return { stop };
}
