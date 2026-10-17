import {
  DEFAULT_FEED_FAILURE_TTL_MS,
  DEFAULT_FEED_MISSING_TTL_MS,
  FeedCache,
  FeedMissingError,
} from './feed-cache';

const T0 = new Date('2026-10-14T12:00:00.000Z').getTime();
const MINUTE = 60_000;

/** A load whose promise the test settles by hand. */
function deferredLoad<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const load = jest.fn(
    () =>
      new Promise<T>((onValue, onError) => {
        resolve = onValue;
        reject = onError;
      }),
  );
  return {
    load,
    resolve: (value: T) => resolve(value),
    reject: (error: unknown) => reject(error),
  };
}

describe('FeedCache', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shares one load in flight between callers', async () => {
    const cache = new FeedCache<string[]>({ ttlMs: MINUTE });
    const feed = deferredLoad<string[]>();

    const first = cache.get('all', feed.load);
    const second = cache.get('all', feed.load);
    await jest.advanceTimersByTimeAsync(0);
    feed.resolve(['job-1']);

    await expect(first).resolves.toEqual(['job-1']);
    await expect(second).resolves.toEqual(['job-1']);
    expect(feed.load).toHaveBeenCalledTimes(1);
  });

  it('keeps a feed per key', async () => {
    const cache = new FeedCache<string>({ ttlMs: MINUTE });

    await expect(cache.get('gitlab', async () => 'a')).resolves.toBe('a');
    await expect(cache.get('stripe', async () => 'b')).resolves.toBe('b');
    expect(cache.size).toBe(2);
  });

  it('peeks at what memory holds without starting a load or a reload', async () => {
    const cache = new FeedCache<number>({ ttlMs: MINUTE });
    const load = jest.fn(async () => 1);
    const pending = deferredLoad<number>();

    expect(cache.peek('all')).toBeUndefined();
    await cache.get('all', load);
    void cache.get('slow', pending.load);
    await expect(
      cache.get('gone', () => Promise.reject(new FeedMissingError('404'))),
    ).rejects.toThrow('404');
    jest.setSystemTime(T0 + MINUTE);

    expect(cache.peek('all')).toEqual({ status: 'fulfilled', value: 1 });
    expect(cache.peek('slow')).toBeUndefined();
    expect(cache.peek('gone')).toMatchObject({ status: 'rejected' });
    expect(load).toHaveBeenCalledTimes(1);
    jest.setSystemTime(T0 + 2 * MINUTE);
    expect(cache.peek('all')).toBeUndefined();
    pending.resolve(2);
  });

  it('answers from memory while fresh, and reloads once the TTL passed', async () => {
    const cache = new FeedCache<number>({ ttlMs: MINUTE });
    let version = 0;
    const load = jest.fn(async () => ++version);

    await expect(cache.get('all', load)).resolves.toBe(1);
    jest.setSystemTime(T0 + MINUTE - 1);
    await expect(cache.get('all', load)).resolves.toBe(1);
    expect(load).toHaveBeenCalledTimes(1);
    jest.setSystemTime(T0 + MINUTE);
    await expect(cache.get('all', load)).resolves.toBe(1);
    await jest.advanceTimersByTimeAsync(0);
    await expect(cache.get('all', load)).resolves.toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('serves an expired feed at once while one reload runs, and replaces it when the reload succeeds', async () => {
    const cache = new FeedCache<string>({ ttlMs: MINUTE });
    await cache.get('all', async () => 'old');
    jest.setSystemTime(T0 + MINUTE + 1);
    const reload = deferredLoad<string>();

    // A caller with no time to wait still gets the stale feed.
    await expect(
      cache.get('all', reload.load, { deadline: Date.now() }),
    ).resolves.toBe('old');
    await expect(cache.get('all', reload.load)).resolves.toBe('old');
    await jest.advanceTimersByTimeAsync(0);
    expect(reload.load).toHaveBeenCalledTimes(1);

    reload.resolve('new');
    await jest.advanceTimersByTimeAsync(0);
    await expect(cache.get('all', reload.load)).resolves.toBe('new');
    expect(reload.load).toHaveBeenCalledTimes(1);
  });

  describe('after a failed reload', () => {
    const FAILURE_TTL_MS = 10_000;

    /** A cache whose feed "old" loaded at T0 and failed to reload at T0 + MINUTE. */
    async function failedReload(error: unknown = new Error('HTTP 503')) {
      const cache = new FeedCache<string>({
        ttlMs: MINUTE,
        failureTtlMs: FAILURE_TTL_MS,
      });
      await cache.get('all', async () => 'old');
      jest.setSystemTime(T0 + MINUTE);
      const reload = jest.fn<Promise<string>, []>().mockRejectedValue(error);
      await expect(cache.get('all', reload)).resolves.toBe('old');
      await jest.advanceTimersByTimeAsync(0);
      expect(reload).toHaveBeenCalledTimes(1);
      return { cache, reload };
    }

    it('keeps serving the stale feed', async () => {
      const { cache, reload } = await failedReload();

      await expect(cache.get('all', reload)).resolves.toBe('old');
      await expect(cache.get('all', reload)).resolves.toBe('old');
    });

    it('tries no other reload for failureTtlMs, then reloads', async () => {
      const { cache, reload } = await failedReload();

      jest.setSystemTime(T0 + MINUTE + FAILURE_TTL_MS - 1);
      await expect(cache.get('all', reload)).resolves.toBe('old');
      await jest.advanceTimersByTimeAsync(0);
      expect(reload).toHaveBeenCalledTimes(1);

      jest.setSystemTime(T0 + MINUTE + FAILURE_TTL_MS);
      reload.mockResolvedValue('new');
      await expect(cache.get('all', reload)).resolves.toBe('old');
      await jest.advanceTimersByTimeAsync(0);
      expect(reload).toHaveBeenCalledTimes(2);
      await expect(cache.get('all', reload)).resolves.toBe('new');
    });

    it('drops the stale feed when the reload finds the feed missing', async () => {
      const missing = new FeedMissingError('no board named "acme"');
      const { cache, reload } = await failedReload(missing);

      await expect(cache.get('all', reload)).rejects.toBe(missing);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('loads cold past the stale limit (one more TTL)', async () => {
      const { cache } = await failedReload();
      jest.setSystemTime(T0 + 2 * MINUTE);
      const feed = deferredLoad<string>();

      const cold = cache.get('all', feed.load);
      await jest.advanceTimersByTimeAsync(0);
      feed.resolve('new');

      await expect(cold).resolves.toBe('new');
      expect(feed.load).toHaveBeenCalledTimes(1);
    });
  });

  it('remembers a reload that fails past the stale limit like a failed load', async () => {
    const cache = new FeedCache<string>({ ttlMs: MINUTE });
    const failure = new Error('HTTP 503');
    await cache.get('all', async () => 'old');
    jest.setSystemTime(T0 + MINUTE);
    const reload = deferredLoad<string>();
    await expect(cache.get('all', reload.load)).resolves.toBe('old');
    await jest.advanceTimersByTimeAsync(0);

    jest.setSystemTime(T0 + 2 * MINUTE);
    // Still reloading: served, and not dropped.
    await expect(cache.get('all', reload.load)).resolves.toBe('old');
    reload.reject(failure);
    await jest.advanceTimersByTimeAsync(0);

    await expect(cache.get('all', reload.load)).rejects.toBe(failure);
    expect(reload.load).toHaveBeenCalledTimes(1);
  });

  it('serves a stale feed for at most one more TTL, then loads it cold', async () => {
    const cache = new FeedCache<string>({ ttlMs: MINUTE });
    await cache.get('all', async () => 'old');
    jest.setSystemTime(T0 + 2 * MINUTE);
    const feed = deferredLoad<string>();

    const cold = cache.get('all', feed.load);
    await jest.advanceTimersByTimeAsync(0);
    feed.resolve('new');

    await expect(cold).resolves.toBe('new');
  });

  it(`remembers a failed load for failureTtlMs (default ${DEFAULT_FEED_FAILURE_TTL_MS / MINUTE} min)`, async () => {
    const cache = new FeedCache<string>({ ttlMs: MINUTE });
    const failure = new Error('HTTP 500');
    const load = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(failure)
      .mockResolvedValue('feed');

    await expect(cache.get('all', load)).rejects.toBe(failure);
    jest.setSystemTime(T0 + DEFAULT_FEED_FAILURE_TTL_MS - 1);
    await expect(cache.get('all', load)).rejects.toBe(failure);
    expect(load).toHaveBeenCalledTimes(1);

    jest.setSystemTime(T0 + DEFAULT_FEED_FAILURE_TTL_MS);
    await expect(cache.get('all', load)).resolves.toBe('feed');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it(`remembers a missing feed for missingTtlMs (default ${DEFAULT_FEED_MISSING_TTL_MS / (60 * MINUTE)} h)`, async () => {
    const cache = new FeedCache<string>({
      ttlMs: MINUTE,
      failureTtlMs: MINUTE,
    });
    const missing = new FeedMissingError('no board named "acme"');
    const load = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(missing)
      .mockResolvedValue('feed');

    await expect(cache.get('acme', load)).rejects.toBe(missing);
    jest.setSystemTime(T0 + DEFAULT_FEED_MISSING_TTL_MS - 1);
    await expect(cache.get('acme', load)).rejects.toBe(missing);
    jest.setSystemTime(T0 + DEFAULT_FEED_MISSING_TTL_MS);
    await expect(cache.get('acme', load)).resolves.toBe('feed');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not cancel the load when a caller's signal aborts", async () => {
    const cache = new FeedCache<string>({ ttlMs: MINUTE });
    const feed = deferredLoad<string>();
    const controller = new AbortController();

    const impatient = cache.get('all', feed.load, {
      signal: controller.signal,
    });
    const patient = cache.get('all', feed.load);
    await jest.advanceTimersByTimeAsync(0);
    controller.abort();

    await expect(impatient).resolves.toBeUndefined();
    feed.resolve('feed');
    await expect(patient).resolves.toBe('feed');
    await expect(cache.get('all', feed.load)).resolves.toBe('feed');
    expect(feed.load).toHaveBeenCalledTimes(1);
    expect(feed.load).toHaveBeenCalledWith();
  });

  it('stops waiting one second before the deadline, leaving the load running', async () => {
    const cache = new FeedCache<string>({ ttlMs: MINUTE });
    const feed = deferredLoad<string>();
    let answer: string | undefined | null = null;

    void cache.get('all', feed.load, { deadline: T0 + 3_000 }).then((value) => {
      answer = value;
    });
    await jest.advanceTimersByTimeAsync(1_999);
    expect(answer).toBeNull();
    await jest.advanceTimersByTimeAsync(1);
    expect(answer).toBeUndefined();

    feed.resolve('feed');
    await expect(cache.get('all', feed.load)).resolves.toBe('feed');
    expect(feed.load).toHaveBeenCalledTimes(1);
  });

  it('starts the load even for a caller that cannot wait', async () => {
    const cache = new FeedCache<string>({ ttlMs: MINUTE });
    const controller = new AbortController();
    controller.abort();
    const load = jest.fn(async () => 'feed');

    await expect(
      cache.get('all', load, { deadline: T0 + 500 }),
    ).resolves.toBeUndefined();
    await expect(
      cache.get('other', load, { signal: controller.signal }),
    ).resolves.toBeUndefined();
    await jest.advanceTimersByTimeAsync(0);

    expect(load).toHaveBeenCalledTimes(2);
    await expect(cache.get('all', load)).resolves.toBe('feed');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('answers a failure to a caller that was waiting for the load', async () => {
    const cache = new FeedCache<string>({ ttlMs: MINUTE });
    const feed = deferredLoad<string>();
    const failure = new Error('HTTP 502');

    const waiting = cache.get('all', feed.load, { deadline: T0 + 10_000 });
    await jest.advanceTimersByTimeAsync(0);
    feed.reject(failure);

    await expect(waiting).rejects.toBe(failure);
  });

  it('drops spent entries, those of other keys too, at most once per TTL', async () => {
    const cache = new FeedCache<string>({ ttlMs: MINUTE });
    await cache.get('a', async () => 'a');
    await cache.get('b', async () => 'b');
    expect(cache.size).toBe(2);

    // Expired but still served stale for one more TTL: kept.
    jest.setSystemTime(T0 + MINUTE);
    await cache.get('c', async () => 'c');
    expect(cache.size).toBe(3);

    jest.setSystemTime(T0 + 2 * MINUTE);
    await cache.get('d', async () => 'd');

    expect(cache.size).toBe(2);
  });
});
