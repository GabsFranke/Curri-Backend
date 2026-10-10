import {
  leaseExpiry,
  leaseHeld,
  leaseLapsed,
  queuedLeaseExpiry,
  runningLeaseLapsed,
  RUN_HEARTBEAT_MS,
  RUN_LEASE_MS,
  startHeartbeat,
} from './run-lease';

describe('run lease', () => {
  it('leases for 60 s and renews every 15 s', () => {
    expect(RUN_LEASE_MS).toBe(60_000);
    expect(RUN_HEARTBEAT_MS).toBe(15_000);
    expect(leaseExpiry(new Date('2026-10-08T10:00:00Z'))).toEqual(
      new Date('2026-10-08T10:01:00Z'),
    );
  });

  it('gives a queued match run the end of its 2-hour queue TTL as its lease', () => {
    expect(queuedLeaseExpiry(new Date('2026-10-08T10:00:00Z'))).toEqual(
      new Date('2026-10-08T12:00:00Z'),
    );
  });

  it('holds a lease only while running and unexpired', () => {
    const now = new Date('2026-10-08T10:00:00Z');
    expect(leaseHeld(now)).toEqual({
      status: 'running',
      lease_expires_at: { gt: now },
    });
  });

  it('treats an active search run with a NULL or expired lease as lapsed', () => {
    const now = new Date('2026-10-08T10:00:00Z');
    expect(leaseLapsed(now)).toEqual({
      status: { in: ['queued', 'running'] },
      OR: [{ lease_expires_at: null }, { lease_expires_at: { lt: now } }],
    });
  });

  it('treats only a running match run with a NULL or expired lease as lapsed (queued runs wait)', () => {
    const now = new Date('2026-10-08T10:00:00Z');
    expect(runningLeaseLapsed(now)).toEqual({
      status: 'running',
      OR: [{ lease_expires_at: null }, { lease_expires_at: { lt: now } }],
    });
  });
});

describe('startHeartbeat', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /** Lets the renewal promise chain settle. */
  const flush = async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
  };

  it('renews the lease every heartbeat while the run is owned', async () => {
    const renew = jest.fn().mockResolvedValue(1);
    const onLost = jest.fn();
    const heartbeat = startHeartbeat(renew, { onLost });

    await jest.advanceTimersByTimeAsync(RUN_HEARTBEAT_MS - 1);
    expect(renew).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(renew).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(RUN_HEARTBEAT_MS * 2);
    expect(renew).toHaveBeenCalledTimes(3);
    expect(onLost).not.toHaveBeenCalled();

    heartbeat.stop();
    await jest.advanceTimersByTimeAsync(RUN_HEARTBEAT_MS * 4);
    expect(renew).toHaveBeenCalledTimes(3);
  });

  it('stops and reports the loss once a renewal updates no row', async () => {
    const renew = jest
      .fn()
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const onLost = jest.fn();
    startHeartbeat(renew, { onLost });

    await jest.advanceTimersByTimeAsync(RUN_HEARTBEAT_MS * 2);
    await flush();
    expect(onLost).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(RUN_HEARTBEAT_MS * 4);
    expect(renew).toHaveBeenCalledTimes(2);
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it('keeps renewing after a failed renewal', async () => {
    const failure = new Error('connection reset');
    const renew = jest.fn().mockRejectedValueOnce(failure).mockResolvedValue(1);
    const onError = jest.fn();
    const onLost = jest.fn();
    const heartbeat = startHeartbeat(renew, { onLost, onError });

    await jest.advanceTimersByTimeAsync(RUN_HEARTBEAT_MS * 2);
    await flush();

    expect(onError).toHaveBeenCalledWith(failure);
    expect(renew).toHaveBeenCalledTimes(2);
    expect(onLost).not.toHaveBeenCalled();
    heartbeat.stop();
  });

  it('never overlaps renewals', async () => {
    let finish!: (rows: number) => void;
    const renew = jest.fn(
      () =>
        new Promise<number>((resolve) => {
          finish = resolve;
        }),
    );
    const heartbeat = startHeartbeat(renew, { onLost: jest.fn() });

    await jest.advanceTimersByTimeAsync(RUN_HEARTBEAT_MS * 3);
    expect(renew).toHaveBeenCalledTimes(1);

    finish(1);
    await flush();
    await jest.advanceTimersByTimeAsync(RUN_HEARTBEAT_MS);
    expect(renew).toHaveBeenCalledTimes(2);
    heartbeat.stop();
  });
});
