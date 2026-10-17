/** How long a failed load is remembered by default: the feed is not asked again meanwhile. */
export const DEFAULT_FEED_FAILURE_TTL_MS = 10 * 60 * 1000;

/** How long a missing feed ({@link FeedMissingError}) is remembered by default. */
export const DEFAULT_FEED_MISSING_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * How long before its deadline a caller stops waiting for a load, so it
 * still has time to answer.
 */
export const FEED_WAIT_MARGIN_MS = 1000;

/**
 * Thrown by a feed load when the feed does not exist (an unknown company
 * answering 404). The cache remembers it for its `missingTtlMs`.
 */
export class FeedMissingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeedMissingError';
  }
}

/** Configuration of a {@link FeedCache}. */
export interface FeedCacheOptions {
  /**
   * How long a loaded feed stays fresh; it is then served stale while it
   * reloads, for at most one more `ttlMs`.
   */
  ttlMs: number;
  /**
   * How long a failed load is remembered, and how long after a failed
   * reload the next one may start (default {@link DEFAULT_FEED_FAILURE_TTL_MS}).
   */
  failureTtlMs?: number;
  /** How long a missing feed is remembered (default {@link DEFAULT_FEED_MISSING_TTL_MS}). */
  missingTtlMs?: number;
}

/** When a caller of {@link FeedCache.get} stops waiting for a load. */
export interface FeedWaitOptions {
  /** Aborting it ends the caller's wait, never the load. */
  signal?: AbortSignal;
  /**
   * Epoch ms at which the caller stops waiting for its answer: it stops
   * waiting for a load {@link FEED_WAIT_MARGIN_MS} before.
   */
  deadline?: number;
}

type FeedEntry<T> =
  | { state: 'loading'; promise: Promise<T> }
  | {
      state: 'ready';
      value: T;
      expiresAt: number;
      reloading?: boolean;
      /** After a failed reload: when the next one may start (epoch ms). */
      retryAt?: number;
    }
  | { state: 'failed'; error: unknown; expiresAt: number };

/**
 * In-memory cache of whole feeds (a job board's full list, one company's
 * postings), keyed by a string and shared by every search of a provider.
 *
 * {@link get} answers a fresh feed from memory, or waits for the one load
 * in flight. A load runs on its own, never on one caller's signal, so a
 * caller that gives up cancels nothing and the next caller finds the
 * result.
 *
 * An expired feed is served stale while one reload runs, and replaced
 * when the reload succeeds, so only a cold start (a key never loaded, or
 * one dropped) makes a caller wait. A stale feed is served for at most one
 * more `ttlMs`; past that it is dropped and loaded cold.
 *
 * A load that throws is remembered for `failureTtlMs` (its error is
 * thrown again meanwhile), so a failing feed is not hammered; one that
 * throws {@link FeedMissingError} for `missingTtlMs`. A reload that throws
 * anything else keeps the stale feed served up to its limit, and the next
 * reload starts no earlier than `failureTtlMs` later; a reload that finds
 * the feed missing, or fails past that limit, is remembered like a first
 * load. Spent entries are dropped when touched, and all of them at most
 * once per `ttlMs`.
 */
export class FeedCache<T> {
  readonly ttlMs: number;
  readonly failureTtlMs: number;
  readonly missingTtlMs: number;
  private readonly entries = new Map<string, FeedEntry<T>>();
  /** When expired entries were last dropped (epoch ms). */
  private lastSweep = 0;

  constructor(options: FeedCacheOptions) {
    this.ttlMs = options.ttlMs;
    this.failureTtlMs = options.failureTtlMs ?? DEFAULT_FEED_FAILURE_TTL_MS;
    this.missingTtlMs = options.missingTtlMs ?? DEFAULT_FEED_MISSING_TTL_MS;
  }

  /**
   * The feed of `key`: from memory (fresh, or stale while `load()` reloads
   * it), else from the load in flight, else from a new `load()`. The caller
   * waits for a load until its `signal` aborts or its `deadline` minus
   * {@link FEED_WAIT_MARGIN_MS} passes; then it gets undefined while the
   * load goes on.
   *
   * @returns the feed, or undefined when the caller stopped waiting first
   * @throws the error of the load, also while it is remembered
   */
  async get(
    key: string,
    load: () => Promise<T>,
    options: FeedWaitOptions = {},
  ): Promise<T | undefined> {
    const now = Date.now();
    this.sweep(now);
    let entry = this.entries.get(key);
    if (entry && this.isSpent(entry, now)) {
      this.entries.delete(key);
      entry = undefined;
    }
    if (entry?.state === 'ready') {
      if (
        entry.expiresAt <= now &&
        !entry.reloading &&
        (entry.retryAt === undefined || entry.retryAt <= now)
      ) {
        entry.reloading = true;
        void this.start(key, load, entry);
      }
      return entry.value;
    }
    if (entry?.state === 'failed') {
      throw entry.error;
    }
    return this.wait(
      entry?.state === 'loading' ? entry.promise : this.start(key, load),
      options,
    );
  }

  /**
   * What memory holds for `key`, starting no load and no reload: the feed
   * (fresh, or stale within its limit) or the remembered failure.
   *
   * @returns undefined when nothing is held, or while a first load runs
   */
  peek(key: string): PromiseSettledResult<T> | undefined {
    const entry = this.entries.get(key);
    if (!entry || this.isSpent(entry, Date.now())) {
      return undefined;
    }
    if (entry.state === 'ready') {
      return { status: 'fulfilled', value: entry.value };
    }
    return entry.state === 'failed'
      ? { status: 'rejected', reason: entry.error }
      : undefined;
  }

  /** Number of entries held, expired ones not dropped yet included (for tests and logs). */
  get size(): number {
    return this.entries.size;
  }

  /**
   * Starts the load of `key` and records its outcome when it settles. A
   * reload of `stale` leaves it in place (served meanwhile) and replaces
   * it when it settles, except when it fails, not as missing, before the
   * stale feed's limit: the stale feed then stays, and its next reload
   * waits `failureTtlMs`. A first load is recorded as loading.
   */
  private start(
    key: string,
    load: () => Promise<T>,
    stale?: FeedEntry<T>,
  ): Promise<T> {
    const promise = Promise.resolve().then(() => load());
    const entry: FeedEntry<T> = stale ?? { state: 'loading', promise };
    if (!stale) {
      this.entries.set(key, entry);
    }
    promise.then(
      (value) => {
        if (this.entries.get(key) === entry) {
          this.entries.set(key, {
            state: 'ready',
            value,
            expiresAt: Date.now() + this.ttlMs,
          });
        }
      },
      (error: unknown) => {
        if (this.entries.get(key) !== entry) {
          return;
        }
        const now = Date.now();
        if (
          entry.state === 'ready' &&
          !(error instanceof FeedMissingError) &&
          now < entry.expiresAt + this.ttlMs
        ) {
          entry.reloading = false;
          entry.retryAt = now + this.failureTtlMs;
          return;
        }
        this.entries.set(key, {
          state: 'failed',
          error,
          expiresAt:
            now +
            (error instanceof FeedMissingError
              ? this.missingTtlMs
              : this.failureTtlMs),
        });
      },
    );
    return promise;
  }

  /**
   * `promise`'s outcome, or undefined once `signal` aborts or `deadline`
   * minus {@link FEED_WAIT_MARGIN_MS} passes, whichever comes first.
   */
  private async wait(
    promise: Promise<T>,
    { signal, deadline }: FeedWaitOptions,
  ): Promise<T | undefined> {
    if (signal === undefined && deadline === undefined) {
      return promise;
    }
    if (
      signal?.aborted ||
      (deadline !== undefined && deadline - FEED_WAIT_MARGIN_MS <= Date.now())
    ) {
      return undefined;
    }
    let timer: NodeJS.Timeout | undefined;
    let stop: (() => void) | undefined;
    const stopped = new Promise<undefined>((resolve) => {
      stop = () => resolve(undefined);
      signal?.addEventListener('abort', stop, { once: true });
      if (deadline !== undefined) {
        timer = setTimeout(
          stop,
          Math.max(0, deadline - FEED_WAIT_MARGIN_MS - Date.now()),
        );
      }
    });
    try {
      return await Promise.race([promise, stopped]);
    } finally {
      clearTimeout(timer);
      if (stop) {
        signal?.removeEventListener('abort', stop);
      }
    }
  }

  /**
   * Whether `entry` is no longer served at `now`: a failure past its
   * memory, or a feed stale for more than one `ttlMs` and not reloading.
   */
  private isSpent(entry: FeedEntry<T>, now: number): boolean {
    switch (entry.state) {
      case 'loading':
        return false;
      case 'failed':
        return entry.expiresAt <= now;
      case 'ready':
        return !entry.reloading && entry.expiresAt + this.ttlMs <= now;
    }
  }

  /** Drops every spent entry, at most once per `ttlMs`. */
  private sweep(now: number): void {
    if (now - this.lastSweep < this.ttlMs) {
      return;
    }
    this.lastSweep = now;
    for (const [key, entry] of this.entries) {
      if (this.isSpent(entry, now)) {
        this.entries.delete(key);
      }
    }
  }
}
