import { JobProviderError } from '../errors/job-errors';

/** Pause after a 429 when the response has no usable `Retry-After`. */
export const DEFAULT_RATE_LIMIT_PAUSE_MS = 60_000;

/** Longest pause a `Retry-After` may impose. */
export const MAX_RATE_LIMIT_PAUSE_MS = 10 * 60_000;

/** Options of {@link RequestSpacer.acquire}. */
export interface AcquireOptions {
  /** Aborting it removes the waiter from the queue and frees its turn. */
  signal?: AbortSignal;
  /**
   * Epoch ms by which the request must have started. A waiter whose
   * projected start is later is refused at once instead of queueing.
   */
  deadline?: number;
  /**
   * Queue ahead of the waiters already queued (behind earlier `first`
   * waiters only): for a caller that waited out a throttle and retries,
   * so it takes the first slot after the pause.
   */
  first?: boolean;
}

interface Waiter {
  resolve: () => void;
  reject: (error: JobProviderError) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
  /** Epoch ms by which it must have started, when the caller set one. */
  deadline?: number;
  /** Whether it queued ahead of the others ({@link AcquireOptions.first}). */
  first?: boolean;
}

/**
 * Spaces one provider's request starts at least `minIntervalMs` apart
 * across every concurrent caller, first come first served.
 *
 * Waiters queue in call order, except that a `first` waiter (a caller
 * retrying after it waited out a throttle) goes ahead of the others. A
 * start time is assigned only when a waiter leaves the queue, so an
 * aborted waiter (removed at once) never holds a turn. A waiter whose projected start would miss its deadline is
 * refused right away (`timeout`, or `rate_limited` while paused) instead of
 * queueing. {@link pauseUntil} stops every start until a time (after a
 * 429) and refuses, as `rate_limited`, the queued waiters that could no
 * longer start by their deadline; the others keep their place.
 *
 * Refusals are {@link JobProviderError}s of `source`.
 */
export class RequestSpacer {
  private readonly queue: Waiter[] = [];
  /** Earliest time (epoch ms) the next request may start. */
  private nextStartAt = 0;
  /** End of the current rate-limit pause (epoch ms), 0 when none. */
  private pausedUntil = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly source: string,
    private readonly minIntervalMs: number,
  ) {}

  /**
   * Resolves when this request may start.
   *
   * @throws JobProviderError `timeout` when `signal` is aborted (before or
   *   while waiting) or the projected start misses `deadline`;
   *   `rate_limited` when a pause makes it miss `deadline`, including a
   *   pause that starts while it waits
   */
  acquire(options: AcquireOptions = {}): Promise<void> {
    const { signal, deadline, first } = options;
    if (signal?.aborted) {
      return Promise.reject(this.error('timeout', 'aborted before its turn'));
    }

    const now = Date.now();
    const position = first ? this.firstWaiters() : this.queue.length;
    const projected =
      Math.max(now, this.nextStartAt) + position * this.minIntervalMs;
    if (position === 0 && projected <= now) {
      this.nextStartAt = now + this.minIntervalMs;
      return Promise.resolve();
    }
    if (deadline !== undefined && projected > deadline) {
      return Promise.reject(
        this.pausedUntil > now
          ? this.error(
              'rate_limited',
              `paused after a rate limit until ${new Date(this.pausedUntil).toISOString()}`,
            )
          : this.error(
              'timeout',
              `its turn would come ${projected - now}ms from now, after the caller's deadline`,
            ),
      );
    }

    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, signal, deadline, first };
      if (signal) {
        waiter.onAbort = () => {
          this.remove(waiter);
          reject(this.error('timeout', 'aborted while waiting for its turn'));
        };
        signal.addEventListener('abort', waiter.onAbort, { once: true });
      }
      this.queue.splice(position, 0, waiter);
      this.schedule();
    });
  }

  /**
   * Holds every request start until `until` (epoch ms; a later pause
   * already in force is kept). A queued waiter whose projected start (the
   * pause end plus its place among the waiters kept, times the interval)
   * is after its deadline is refused as `rate_limited`. Waiters with no
   * deadline, or one that still fits, keep their place.
   */
  pauseUntil(until: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, until);
    this.nextStartAt = Math.max(this.nextStartAt, until);
    const start = Math.max(Date.now(), this.nextStartAt);
    const kept: Waiter[] = [];
    const refused: Waiter[] = [];
    for (const waiter of this.queue) {
      const projected = start + kept.length * this.minIntervalMs;
      if (waiter.deadline !== undefined && projected > waiter.deadline) {
        refused.push(waiter);
      } else {
        kept.push(waiter);
      }
    }
    this.queue.splice(0, this.queue.length, ...kept);
    this.clearTimer();
    for (const waiter of refused) {
      this.detach(waiter);
      waiter.reject(
        this.error('rate_limited', 'refused by a rate-limit pause'),
      );
    }
    this.schedule();
  }

  /** Number of waiters in the queue (for tests and logs). */
  get waiting(): number {
    return this.queue.length;
  }

  /** How many waiters at the head of the queue queued `first`. */
  private firstWaiters(): number {
    let count = 0;
    while (count < this.queue.length && this.queue[count].first) {
      count += 1;
    }
    return count;
  }

  /** Sets the timer that starts the head of the queue, if none is set. */
  private schedule(): void {
    if (this.timer || this.queue.length === 0) {
      return;
    }
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        this.release();
      },
      Math.max(0, this.nextStartAt - Date.now()),
    );
  }

  /** Starts the head of the queue, then schedules the next one. */
  private release(): void {
    const now = Date.now();
    if (now < this.nextStartAt) {
      this.schedule();
      return;
    }
    const waiter = this.queue.shift();
    if (waiter) {
      this.detach(waiter);
      this.nextStartAt = now + this.minIntervalMs;
      waiter.resolve();
    }
    this.schedule();
  }

  private remove(waiter: Waiter): void {
    const index = this.queue.indexOf(waiter);
    if (index >= 0) {
      this.queue.splice(index, 1);
    }
    if (this.queue.length === 0) {
      this.clearTimer();
    }
  }

  private detach(waiter: Waiter): void {
    if (waiter.onAbort) {
      waiter.signal?.removeEventListener('abort', waiter.onAbort);
    }
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private error(
    kind: 'timeout' | 'rate_limited',
    reason: string,
  ): JobProviderError {
    return new JobProviderError(
      this.source,
      kind,
      `${this.source} request not sent: ${reason}`,
    );
  }
}

/**
 * How long to pause after a 429, from its `Retry-After` header: delta
 * seconds or an HTTP date, relative to `now`. Missing, invalid or past
 * values give `defaultMs` ({@link DEFAULT_RATE_LIMIT_PAUSE_MS} unless
 * given); the result is capped at `maxMs` ({@link MAX_RATE_LIMIT_PAUSE_MS}
 * unless given).
 */
export function retryAfterMs(
  header: unknown,
  now: number = Date.now(),
  defaultMs: number = DEFAULT_RATE_LIMIT_PAUSE_MS,
  maxMs: number = MAX_RATE_LIMIT_PAUSE_MS,
): number {
  const value = Array.isArray(header) ? (header[0] as unknown) : header;
  let ms: number | undefined;
  if (typeof value === 'number' && Number.isFinite(value)) {
    ms = value * 1000;
  } else if (typeof value === 'string' && value.trim() !== '') {
    const trimmed = value.trim();
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      ms = Number(trimmed) * 1000;
    } else {
      const at = Date.parse(trimmed);
      ms = Number.isNaN(at) ? undefined : at - now;
    }
  }
  if (ms === undefined || !(ms > 0)) {
    return Math.min(defaultMs, maxMs);
  }
  return Math.min(Math.ceil(ms), maxMs);
}
