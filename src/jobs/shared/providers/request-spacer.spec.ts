import { JobProviderError } from '../errors/job-errors';
import {
  DEFAULT_RATE_LIMIT_PAUSE_MS,
  MAX_RATE_LIMIT_PAUSE_MS,
  RequestSpacer,
  retryAfterMs,
} from './request-spacer';

const T0 = new Date('2026-10-09T12:00:00.000Z').getTime();

/** Settles `promise` into `{ at, error }` once it resolves or rejects. */
function track(promise: Promise<void>) {
  const result: { at?: number; error?: JobProviderError } = {};
  promise.then(
    () => {
      result.at = Date.now() - T0;
    },
    (error: JobProviderError) => {
      result.error = error;
    },
  );
  return result;
}

describe('RequestSpacer', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('starts requests at least the interval apart, first come first served', async () => {
    const spacer = new RequestSpacer('board', 1000);

    const starts = [1, 2, 3].map(() => track(spacer.acquire()));
    await jest.advanceTimersByTimeAsync(0);
    expect(starts.map((start) => start.at)).toEqual([0, undefined, undefined]);

    await jest.advanceTimersByTimeAsync(2000);
    expect(starts.map((start) => start.at)).toEqual([0, 1000, 2000]);
  });

  it('starts at once when idle, measuring from the last start', async () => {
    const spacer = new RequestSpacer('board', 1000);

    await spacer.acquire();
    await jest.advanceTimersByTimeAsync(1500);
    const next = track(spacer.acquire());
    await jest.advanceTimersByTimeAsync(0);

    expect(next.at).toBe(1500);
  });

  it('drops a waiter aborted while waiting and gives its turn to the next one', async () => {
    const spacer = new RequestSpacer('board', 1000);
    await spacer.acquire();
    const controllers = [1, 2, 3, 4, 5].map(() => new AbortController());
    const aborted = controllers.map((controller) =>
      track(spacer.acquire({ signal: controller.signal })),
    );
    expect(spacer.waiting).toBe(5);

    await jest.advanceTimersByTimeAsync(100);
    controllers.forEach((controller) => controller.abort());
    await jest.advanceTimersByTimeAsync(0);

    expect(spacer.waiting).toBe(0);
    for (const waiter of aborted) {
      expect(waiter.at).toBeUndefined();
      expect(waiter.error).toBeInstanceOf(JobProviderError);
      expect(waiter.error?.kind).toBe('timeout');
      expect(waiter.error?.provider).toBe('board');
    }
    // The aborted waiters held no turn: the next request starts one
    // interval after the last real start, not five.
    const next = track(spacer.acquire());
    await jest.advanceTimersByTimeAsync(900);
    expect(next.at).toBe(1000);
  });

  it('refuses an already aborted call without queueing it', async () => {
    const spacer = new RequestSpacer('board', 1000);
    const controller = new AbortController();
    controller.abort();

    await expect(
      spacer.acquire({ signal: controller.signal }),
    ).rejects.toMatchObject({ kind: 'timeout' });
    expect(spacer.waiting).toBe(0);
  });

  it('refuses at once a call whose turn would miss its deadline, keeping no turn for it', async () => {
    const spacer = new RequestSpacer('board', 1000);
    await spacer.acquire();
    const queued = track(spacer.acquire());

    await expect(spacer.acquire({ deadline: T0 + 1500 })).rejects.toMatchObject(
      { kind: 'timeout', provider: 'board' },
    );
    const fits = track(spacer.acquire({ deadline: T0 + 2000 }));
    await jest.advanceTimersByTimeAsync(2000);

    expect(queued.at).toBe(1000);
    expect(fits.at).toBe(2000);
  });

  it('pauses after a rate limit: refuses only the queued waiters that cannot start by their deadline, and holds new starts', async () => {
    const spacer = new RequestSpacer('board', 1000);
    await spacer.acquire();
    const hurried = track(spacer.acquire({ deadline: T0 + 30_000 }));
    const patient = track(spacer.acquire());
    // Kept, it starts one interval after the pause end: just in time.
    const fits = track(spacer.acquire({ deadline: T0 + 61_000 }));
    const late = track(spacer.acquire({ deadline: T0 + 61_500 }));

    spacer.pauseUntil(T0 + 60_000);
    await jest.advanceTimersByTimeAsync(0);

    expect(hurried.error?.kind).toBe('rate_limited');
    expect(late.error?.kind).toBe('rate_limited');
    expect(patient.error).toBeUndefined();
    expect(fits.error).toBeUndefined();
    expect(spacer.waiting).toBe(2);
    await expect(
      spacer.acquire({ deadline: T0 + 30_000 }),
    ).rejects.toMatchObject({ kind: 'rate_limited' });
    await jest.advanceTimersByTimeAsync(59_999);
    expect(patient.at).toBeUndefined();
    await jest.advanceTimersByTimeAsync(1);
    expect(patient.at).toBe(60_000);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(fits.at).toBe(61_000);
  });

  it('queues a first waiter ahead of the others, behind earlier first waiters only', async () => {
    const spacer = new RequestSpacer('board', 1000);
    await spacer.acquire();
    spacer.pauseUntil(T0 + 5_000);
    const queued = track(spacer.acquire());
    const retry = track(spacer.acquire({ first: true }));
    const laterRetry = track(spacer.acquire({ first: true }));
    const last = track(spacer.acquire());

    await jest.advanceTimersByTimeAsync(8_000);

    expect([retry.at, laterRetry.at, queued.at, last.at]).toEqual([
      5_000, 6_000, 7_000, 8_000,
    ]);
  });

  it('refuses a first waiter whose first slot is after its deadline', async () => {
    const spacer = new RequestSpacer('board', 1000);
    spacer.pauseUntil(T0 + 5_000);
    track(spacer.acquire());

    await expect(
      spacer.acquire({ first: true, deadline: T0 + 4_999 }),
    ).rejects.toMatchObject({ kind: 'rate_limited' });
    const inTime = track(spacer.acquire({ first: true, deadline: T0 + 5_000 }));
    await jest.advanceTimersByTimeAsync(5_000);

    expect(inTime).toEqual({ at: 5_000 });
  });

  it('keeps the later of two pauses', async () => {
    const spacer = new RequestSpacer('board', 0);
    spacer.pauseUntil(T0 + 10_000);
    spacer.pauseUntil(T0 + 5_000);

    const next = track(spacer.acquire());
    await jest.advanceTimersByTimeAsync(10_000);

    expect(next.at).toBe(10_000);
  });

  it('does not space requests with a 0 interval', async () => {
    const spacer = new RequestSpacer('board', 0);

    const starts = [1, 2, 3].map(() => track(spacer.acquire()));
    await jest.advanceTimersByTimeAsync(0);

    expect(starts.map((start) => start.at)).toEqual([0, 0, 0]);
  });
});

describe('retryAfterMs', () => {
  const now = Date.parse('2026-10-09T12:00:00.000Z');

  it.each<[unknown, number]>([
    ['120', 120_000],
    [' 1.5 ', 1_500],
    [30, 30_000],
    [['45'], 45_000],
    ['Fri, 09 Oct 2026 12:02:00 GMT', 120_000],
    ['3600', MAX_RATE_LIMIT_PAUSE_MS],
    [undefined, DEFAULT_RATE_LIMIT_PAUSE_MS],
    ['', DEFAULT_RATE_LIMIT_PAUSE_MS],
    ['soon', DEFAULT_RATE_LIMIT_PAUSE_MS],
    ['0', DEFAULT_RATE_LIMIT_PAUSE_MS],
    ['Fri, 09 Oct 2026 11:00:00 GMT', DEFAULT_RATE_LIMIT_PAUSE_MS],
  ])('reads %p as %p ms', (header, expected) => {
    expect(retryAfterMs(header, now)).toBe(expected);
  });
});
