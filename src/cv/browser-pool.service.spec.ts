import { EventEmitter } from 'events';
import type { ConfigService } from '@nestjs/config';
import * as puppeteer from 'puppeteer';
import type { LoggerService } from '../logger/logger.service';
import { BrowserPoolService } from './browser-pool.service';

jest.mock('puppeteer', () => ({ launch: jest.fn() }));

// Set to make the next pages fail to lock down
let lockError: Error | null = null;

class FakePage {
  closed = false;
  setJavaScriptEnabled = jest.fn().mockResolvedValue(undefined);
  setOfflineMode = jest
    .fn()
    .mockImplementation(() =>
      lockError ? Promise.reject(lockError) : Promise.resolve(),
    );
  setRequestInterception = jest.fn().mockResolvedValue(undefined);
  on = jest.fn();
}

class FakeContext {
  closed = false;
  pages: FakePage[] = [];
  constructor(private readonly browser: FakeBrowser) {}
  newPage = jest.fn().mockImplementation(() => {
    if (!this.browser.connected) {
      return Promise.reject(new Error('Connection closed'));
    }
    const page = new FakePage();
    this.pages.push(page);
    return Promise.resolve(page);
  });
  close = jest.fn().mockImplementation(() => {
    if (!this.browser.connected) {
      return Promise.reject(new Error('Connection closed'));
    }
    if (this.browser.hangContextClose) {
      return new Promise<void>(() => undefined);
    }
    this.closed = true;
    this.pages.forEach((page) => (page.closed = true));
    return Promise.resolve();
  });
}

let nextPid = 1000;

/**
 * Like Puppeteer's emitter, `once` wraps the handler, so `off` with the
 * original does not remove it. Node's own `off` would, which hid a leak.
 */
class FakeBrowser extends EventEmitter {
  pid = nextPid++;
  connected = true;
  killed = false;
  hangContextClose = false;
  contexts: FakeContext[] = [];
  private readonly child = { pid: this.pid, kill: jest.fn(() => this.kill()) };

  override once(event: string, handler: (...args: unknown[]) => void): this {
    const wrapper = (...args: unknown[]) => {
      this.off(event, wrapper);
      handler(...args);
    };
    return this.on(event, wrapper);
  }
  process = () => this.child;
  /** Chrome going away, however it happened. */
  die() {
    if (this.connected) {
      this.connected = false;
      this.emit('disconnected');
    }
  }
  kill() {
    this.killed = true;
    this.die();
    return true;
  }
  close = jest.fn().mockImplementation(() => {
    this.die();
    return Promise.resolve();
  });
  createBrowserContext = jest.fn().mockImplementation(() => {
    if (!this.connected) {
      return Promise.reject(new Error('Connection closed'));
    }
    const context = new FakeContext(this);
    this.contexts.push(context);
    return Promise.resolve(context);
  });
}

type Sample = { nodeMb: number; chromeMb: Map<number, number> } | null;

/** Memory readings come from the test instead of /proc. */
class TestPool extends BrowserPoolService {
  readings = new Map<number, number>();
  nodeMb = 100;
  unreadable = false;
  protected override sampleMemory(groups: number[]): Sample {
    if (this.unreadable) {
      return null;
    }
    return {
      nodeMb: this.nodeMb,
      chromeMb: new Map(groups.map((g) => [g, this.readings.get(g) ?? 10])),
    };
  }
}

/** A promise settled from the test, to hold a call open. */
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Turns a call's outcome into a value, so a held call never goes unhandled. */
const outcome = <T>(call: Promise<T>) =>
  call.then(
    (value) => ({ ok: true as const, value }),
    (error: Error) => ({ ok: false as const, error }),
  );

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const noop = () => Promise.resolve();

describe('BrowserPoolService', () => {
  const launch = puppeteer.launch as jest.Mock;
  let browsers: FakeBrowser[];
  let configValue: string | undefined;
  let pool: TestPool;
  let killSpy: jest.SpyInstance;

  const configService = {
    get: jest.fn((key: string) =>
      key === 'PUPPETEER_EXECUTABLE_PATH' ? configValue : undefined,
    ),
  } as unknown as ConfigService;
  const warn = jest.fn();
  const log = jest.fn();
  const logger = {
    log,
    warn,
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;

  /** Two jobs at once take both slots, so a slot without a Chrome starts one. */
  const useBothSlots = () =>
    Promise.all([pool.withPage(noop), pool.withPage(noop)]);

  const warned = (pattern: RegExp) =>
    warn.mock.calls.filter(([message]) => pattern.test(String(message)));

  beforeEach(() => {
    browsers = [];
    configValue = undefined;
    lockError = null;
    warn.mockClear();
    log.mockClear();
    launch.mockReset();
    launch.mockImplementation(() => {
      const browser = new FakeBrowser();
      browsers.push(browser);
      return Promise.resolve(browser);
    });
    // Linux kills the process group of a fake pid; the fake Chrome dies instead.
    killSpy = jest.spyOn(process, 'kill').mockImplementation((pid) => {
      browsers.find((browser) => browser.pid === -pid)?.kill();
      return true;
    });
    pool = new TestPool(configService, logger);
  });

  afterEach(async () => {
    jest.useRealTimers();
    await pool.onModuleDestroy();
    killSpy.mockRestore();
  });

  it('locks the page, runs the function and closes the context', async () => {
    const result = await pool.withPage((page) => {
      const fake = page as unknown as FakePage;
      expect(fake.setJavaScriptEnabled).toHaveBeenCalledWith(false);
      expect(fake.setOfflineMode).toHaveBeenCalledWith(true);
      expect(fake.setRequestInterception).toHaveBeenCalledWith(true);
      return Promise.resolve('done');
    });

    expect(result).toBe('done');
    expect(browsers[0].contexts).toHaveLength(1);
    expect(browsers[0].contexts[0].closed).toBe(true);
    expect(browsers[0].contexts[0].pages[0].closed).toBe(true);
  });

  it('launches with the headless args, the protocol timeout and the executable path from config', async () => {
    configValue = '/custom/chrome';
    await pool.withPage(noop);

    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining({
        headless: true,
        executablePath: '/custom/chrome',
        protocolTimeout: 60000,
        timeout: 60000,
        args: expect.arrayContaining(['--no-sandbox', '--disable-gpu']),
      }),
    );
  });

  it('runs 2 at a time, each on its own Chrome, and launches each Chrome once', async () => {
    const gates = Array.from({ length: 5 }, () => deferred());
    let open = 0;
    let maxOpen = 0;
    const calls = gates.map((gate) =>
      pool.withPage(async () => {
        open += 1;
        maxOpen = Math.max(maxOpen, open);
        await gate.promise;
        open -= 1;
      }),
    );

    await flush();
    expect(open).toBe(2);
    expect(browsers).toHaveLength(2);
    expect(browsers[0].contexts).toHaveLength(1);
    expect(browsers[1].contexts).toHaveLength(1);

    gates.forEach((gate) => gate.resolve());
    await Promise.all(calls);
    expect(maxOpen).toBe(2);
    expect(launch).toHaveBeenCalledTimes(2);
    const contexts = browsers.flatMap((browser) => browser.contexts);
    expect(contexts).toHaveLength(5);
    expect(contexts.every((context) => context.closed)).toBe(true);
  });

  it('runs queued calls in the order they arrived', async () => {
    const gates = Array.from({ length: 6 }, () => deferred());
    const started: number[] = [];
    const calls = gates.map((gate, i) =>
      pool.withPage(async () => {
        started.push(i);
        await gate.promise;
      }),
    );

    await flush();
    expect(started).toEqual([0, 1]);

    gates[1].resolve();
    await flush();
    expect(started).toEqual([0, 1, 2]);

    gates[2].resolve();
    gates[0].resolve();
    await flush();
    expect(started).toEqual([0, 1, 2, 3, 4]);

    gates.forEach((gate) => gate.resolve());
    await Promise.all(calls);
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('closes the context of a failing call and frees its slot for the queue', async () => {
    const gates = Array.from({ length: 2 }, () => deferred());
    const failing = outcome(
      pool.withPage(async () => {
        await gates[0].promise;
        throw new Error('render failed');
      }),
    );
    const other = pool.withPage(() => gates[1].promise);
    const queued = [
      pool.withPage(() => Promise.resolve('a')),
      pool.withPage(() => Promise.resolve('b')),
    ];

    await flush();
    gates[0].resolve();
    const result = await failing;
    expect(!result.ok && result.error.message).toBe('render failed');
    expect(browsers[0].contexts[0].closed).toBe(true);

    expect(await Promise.all(queued)).toEqual(['a', 'b']);
    gates[1].resolve();
    await other;
  });

  it('keeps serving the queue when a call fails at context setup', async () => {
    await pool.withPage(noop);
    browsers[0].createBrowserContext.mockRejectedValueOnce(
      new Error('no context'),
    );

    await expect(pool.withPage(noop)).rejects.toThrow('no context');
    await expect(pool.withPage(() => Promise.resolve('ok'))).resolves.toBe(
      'ok',
    );
  });

  it('never runs the function on a page that could not be locked, and frees the slot', async () => {
    const fn = jest.fn().mockResolvedValue('ran');
    lockError = new Error('lock failed');
    await expect(pool.withPage(fn)).rejects.toThrow('lock failed');
    await expect(pool.withPage(fn)).rejects.toThrow('lock failed');
    await expect(pool.withPage(fn)).rejects.toThrow('lock failed');

    expect(fn).not.toHaveBeenCalled();
    expect(browsers[0].contexts.every((context) => context.closed)).toBe(true);

    lockError = null;
    await expect(pool.withPage(fn)).resolves.toBe('ran');
  });

  it('takes its listener off the Chrome when a call ends, so none pile up', async () => {
    await pool.withPage(noop);
    // Only the pool's own listener, which tells it the Chrome is gone
    const resting = browsers[0].listenerCount('disconnected');
    expect(resting).toBe(1);

    for (let i = 0; i < 3; i++) {
      await pool.withPage(noop);
      await expect(
        pool.withPage(() => Promise.reject(new Error('x'))),
      ).rejects.toThrow('x');
    }

    expect(browsers[0].listenerCount('disconnected')).toBe(resting);
  });

  it('retries the launch on the next call after a failed launch, and the queue still gets the slot', async () => {
    launch.mockRejectedValueOnce(new Error('no chrome'));

    const first = outcome(pool.withPage(noop));
    const second = outcome(pool.withPage(() => Promise.resolve('ok')));
    const third = outcome(pool.withPage(() => Promise.resolve('ok too')));
    const results = await Promise.all([first, second, third]);

    expect(!results[0].ok && results[0].error.message).toBe('no chrome');
    expect(results[1]).toEqual({ ok: true, value: 'ok' });
    expect(results[2]).toEqual({ ok: true, value: 'ok too' });
  });

  describe('when Chrome dies', () => {
    it('fails only the call on that Chrome, finishes the other, and launches again on the next call', async () => {
      const gates = [deferred<string>(), deferred<string>()];
      const first = outcome(pool.withPage(() => gates[0].promise));
      const second = outcome(pool.withPage(() => gates[1].promise));
      await flush();

      browsers[0].die();

      const failed = await first;
      expect(!failed.ok && failed.error.message).toMatch(/Chrome stopped/);
      gates[1].resolve('still fine');
      expect(await second).toEqual({ ok: true, value: 'still fine' });
      expect(warned(/crashed/)).toHaveLength(1);

      await expect(pool.withPage(() => Promise.resolve('ok'))).resolves.toBe(
        'ok',
      );
      expect(launch).toHaveBeenCalledTimes(2);
      await useBothSlots();
      expect(launch).toHaveBeenCalledTimes(3);
    });

    it('frees the slots of the calls it failed', async () => {
      const gates = [deferred(), deferred()];
      const caught = gates.map((gate) =>
        outcome(pool.withPage(() => gate.promise)),
      );
      const queued = pool.withPage(() => Promise.resolve('after'));
      await flush();

      browsers[0].die();
      browsers[1].die();

      expect(await queued).toBe('after');
      expect((await Promise.all(caught)).every((r) => !r.ok)).toBe(true);
    });
  });

  describe('time limits', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    it('kills the Chrome of a job that runs over 30 seconds, and the job on the other Chrome finishes', async () => {
      const hung = deferred();
      const other = deferred<string>();
      const slow = outcome(pool.withPage(() => hung.promise));
      await jest.advanceTimersByTimeAsync(10_000);
      const fine = outcome(pool.withPage(() => other.promise));
      await jest.advanceTimersByTimeAsync(19_000);
      expect(browsers[0].killed).toBe(false);

      await jest.advanceTimersByTimeAsync(1_000);
      const result = await slow;
      expect(!result.ok && result.error.message).toMatch(
        /took longer than 30 seconds/,
      );
      expect(browsers[0].killed).toBe(true);
      expect(browsers[1].killed).toBe(false);

      other.resolve('finished');
      expect(await fine).toEqual({ ok: true, value: 'finished' });

      // The slot comes back with a new Chrome
      await useBothSlots();
      expect(launch).toHaveBeenCalledTimes(3);
      hung.resolve();
    });

    it('kills the Chrome when a context does not close in 3 seconds, and the call still returns', async () => {
      await pool.withPage(noop);
      browsers[0].hangContextClose = true;

      let done = false;
      const call = pool
        .withPage(() => Promise.resolve('result'))
        .then((v) => {
          done = true;
          return v;
        });
      await jest.advanceTimersByTimeAsync(2_900);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(200);

      expect(await call).toBe('result');
      expect(browsers[0].killed).toBe(true);
      expect(warned(/did not close in time/)).toHaveLength(1);
      await expect(pool.withPage(noop)).resolves.toBeUndefined();
      expect(launch).toHaveBeenCalledTimes(2);
    });

    it('warns when a context fails to close', async () => {
      await pool.withPage(noop);
      browsers[0].createBrowserContext.mockImplementationOnce(() => {
        const context = new FakeContext(browsers[0]);
        context.close.mockRejectedValue(new Error('close failed'));
        return Promise.resolve(context);
      });

      await pool.withPage(noop);

      expect(
        warned(/Could not close a Chrome context: close failed/),
      ).toHaveLength(1);
    });

    it('rejects a call that waits 2 minutes for a slot, and the slots stay right', async () => {
      // Every job hangs to its 30 second limit, so 2 slots serve 4 jobs in 60
      // seconds and the calls at the back of 12 wait past 120 seconds.
      const hung = deferred();
      const calls = Array.from({ length: 12 }, () =>
        outcome(pool.withPage(() => hung.promise)),
      );
      await jest.advanceTimersByTimeAsync(125_000);
      const results = await Promise.all(calls);

      for (const result of results.slice(10)) {
        expect(!result.ok && result.error.message).toMatch(/Too many renders/);
      }
      expect(results.slice(0, 4).every((r) => !r.ok)).toBe(true);

      // A timed out waiter gave back nothing it never had: still 2 at a time
      const gates = [deferred(), deferred(), deferred()];
      let open = 0;
      const next = gates.map((gate) =>
        pool.withPage(async () => {
          open += 1;
          await gate.promise;
        }),
      );
      await jest.advanceTimersByTimeAsync(0);
      expect(open).toBe(2);
      gates.forEach((gate) => gate.resolve());
      await Promise.all(next);
      hung.resolve();
    });

    it('logs how long a call waited for a slot when it was over a second', async () => {
      const gates = [deferred(), deferred()];
      const held = gates.map((gate) => pool.withPage(() => gate.promise));
      const waiter = pool.withPage(noop);
      await jest.advanceTimersByTimeAsync(2_500);

      gates.forEach((gate) => gate.resolve());
      await Promise.all([...held, waiter]);

      expect(log).toHaveBeenCalledWith(
        expect.stringMatching(/waited for a Chrome slot 2\d{3} ms/),
      );
    });

    it('does not log a wait of under a second', async () => {
      const gate = deferred();
      const held = [
        pool.withPage(() => gate.promise),
        pool.withPage(() => gate.promise),
      ];
      const waiter = pool.withPage(noop);
      await jest.advanceTimersByTimeAsync(500);
      gate.resolve();
      await Promise.all([...held, waiter]);

      expect(
        log.mock.calls.filter(([m]) => /waited for a Chrome slot/.test(m)),
      ).toHaveLength(0);
    });
  });

  describe('memory watchdog', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    it('kills a Chrome over its own limit and fails only its job', async () => {
      const gates = [deferred<string>(), deferred<string>()];
      const first = outcome(pool.withPage(() => gates[0].promise));
      const second = outcome(pool.withPage(() => gates[1].promise));
      await jest.advanceTimersByTimeAsync(0);

      pool.readings.set(browsers[0].pid, 701);
      await jest.advanceTimersByTimeAsync(500);

      const failed = await first;
      expect(!failed.ok && failed.error.message).toMatch(/too much memory/);
      expect(browsers[0].killed).toBe(true);
      expect(browsers[1].killed).toBe(false);
      expect(warned(/killing it/)).toHaveLength(1);

      gates[1].resolve('fine');
      expect(await second).toEqual({ ok: true, value: 'fine' });
    });

    it('leaves Chromes at their limit alone', async () => {
      const gate = deferred<string>();
      const call = pool.withPage(() => gate.promise);
      await jest.advanceTimersByTimeAsync(0);
      pool.readings.set(browsers[0].pid, 700);
      await jest.advanceTimersByTimeAsync(5_000);

      expect(browsers[0].killed).toBe(false);
      gate.resolve('fine');
      await call;
    });

    it('kills the largest Chrome when Node and all Chrome are over 1700 MB', async () => {
      const gates = [deferred<string>(), deferred<string>()];
      const first = outcome(pool.withPage(() => gates[0].promise));
      const second = outcome(pool.withPage(() => gates[1].promise));
      await jest.advanceTimersByTimeAsync(0);

      pool.nodeMb = 500;
      pool.readings.set(browsers[0].pid, 600);
      pool.readings.set(browsers[1].pid, 650);
      await jest.advanceTimersByTimeAsync(500);

      const failed = await second;
      expect(!failed.ok && failed.error.message).toMatch(/ran out of memory/);
      expect(browsers[1].killed).toBe(true);
      expect(browsers[0].killed).toBe(false);

      gates[0].resolve('fine');
      expect((await first).ok).toBe(true);
    });

    it('does not kill anything when the total is exactly at its limit', async () => {
      const gate = deferred<string>();
      const call = pool.withPage(() => gate.promise);
      await jest.advanceTimersByTimeAsync(0);
      pool.nodeMb = 1000;
      pool.readings.set(browsers[0].pid, 700);
      await jest.advanceTimersByTimeAsync(2_000);

      expect(browsers[0].killed).toBe(false);
      gate.resolve('fine');
      await call;
    });

    it('stops watching when no job is running', async () => {
      await pool.withPage(noop);
      const sample = jest.spyOn(
        pool as unknown as { sampleMemory: () => Sample },
        'sampleMemory',
      );
      await jest.advanceTimersByTimeAsync(10_000);

      expect(sample).not.toHaveBeenCalled();
    });

    it('warns once, at the first job, that memory cannot be read', async () => {
      pool.unreadable = true;

      await pool.withPage(noop);
      expect(warned(/Cannot read memory/)).toHaveLength(1);

      const gate = deferred();
      const call = pool.withPage(() => gate.promise);
      await jest.advanceTimersByTimeAsync(5_000);
      gate.resolve();
      await call;
      await pool.withPage(noop);

      const messages = warned(/Cannot read memory/);
      expect(messages).toHaveLength(1);
      expect(String(messages[0][0])).toMatch(/not protected/);
    });

    it('does not warn when memory can be read', async () => {
      await pool.withPage(noop);

      expect(warned(/Cannot read memory/)).toHaveLength(0);
    });
  });

  describe('idle close', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    it('closes every Chrome after 60 seconds with no job running, and starts them again on the next call', async () => {
      const gate = deferred();
      const calls = [
        pool.withPage(() => gate.promise),
        pool.withPage(() => gate.promise),
      ];
      await jest.advanceTimersByTimeAsync(0);
      gate.resolve();
      await Promise.all(calls);

      jest.advanceTimersByTime(59_000);
      expect(browsers[0].close).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1_000);
      expect(browsers[0].close).toHaveBeenCalledTimes(1);
      expect(browsers[1].close).toHaveBeenCalledTimes(1);
      // Closing on purpose is not a crash
      expect(warned(/crashed/)).toHaveLength(0);

      await pool.withPage(noop);
      expect(launch).toHaveBeenCalledTimes(3);
    });

    it('does not close Chrome while a job is running, and counts from the last job ending', async () => {
      const gate = deferred();
      const open = pool.withPage(() => gate.promise);
      await jest.advanceTimersByTimeAsync(29_000);
      expect(browsers[0].close).not.toHaveBeenCalled();
      gate.resolve();
      await open;

      jest.advanceTimersByTime(59_000);
      expect(browsers[0].close).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1_000);
      expect(browsers[0].close).toHaveBeenCalledTimes(1);
    });

    it('restarts the countdown when a call arrives before it ends', async () => {
      await pool.withPage(noop);
      jest.advanceTimersByTime(50_000);
      await pool.withPage(noop);
      jest.advanceTimersByTime(50_000);

      expect(browsers[0].close).not.toHaveBeenCalled();
      expect(launch).toHaveBeenCalledTimes(1);
    });

    it('does not keep the process alive', async () => {
      const spy = jest.spyOn(global, 'setTimeout');
      await pool.withPage(noop);

      const timer = spy.mock.results.at(-1)?.value as {
        hasRef: () => boolean;
      };
      spy.mockRestore();
      expect(timer.hasRef()).toBe(false);
    });
  });

  describe('shutdown', () => {
    it('closes every Chrome on module destroy', async () => {
      const gate = deferred();
      const calls = [
        pool.withPage(() => gate.promise),
        pool.withPage(() => gate.promise),
      ];
      await flush();
      gate.resolve();
      await Promise.all(calls);

      await pool.onModuleDestroy();

      expect(browsers[0].close).toHaveBeenCalledTimes(1);
      expect(browsers[1].close).toHaveBeenCalledTimes(1);
    });

    it('rejects the calls that are waiting, and starts no Chrome for a later call', async () => {
      const gates = [deferred(), deferred()];
      const held = gates.map((gate) =>
        outcome(pool.withPage(() => gate.promise)),
      );
      const waiter = outcome(pool.withPage(noop));
      await flush();

      await pool.onModuleDestroy();

      const waited = await waiter;
      expect(!waited.ok && waited.error.message).toMatch(/shutting down/);
      expect((await Promise.all(held)).every((r) => !r.ok)).toBe(true);
      await expect(pool.withPage(noop)).rejects.toThrow(/shutting down/);
      expect(launch).toHaveBeenCalledTimes(2);
    });

    it('closes a Chrome that was still starting', async () => {
      const starting = deferred<FakeBrowser>();
      launch.mockImplementationOnce(() => starting.promise);
      const call = outcome(pool.withPage(noop));
      await flush();

      await pool.onModuleDestroy();
      const browser = new FakeBrowser();
      starting.resolve(browser);
      const result = await call;
      expect(!result.ok && result.error.message).toMatch(/shutting down/);

      expect(browser.close).toHaveBeenCalledTimes(1);
    });
  });

  it('leaks no slot after a mix of failures', async () => {
    jest.useFakeTimers();
    const hung = deferred();

    launch.mockRejectedValueOnce(new Error('no chrome'));
    await expect(pool.withPage(noop)).rejects.toThrow('no chrome');
    await expect(
      pool.withPage(() => Promise.reject(new Error('fn failed'))),
    ).rejects.toThrow('fn failed');
    lockError = new Error('lock failed');
    await expect(pool.withPage(noop)).rejects.toThrow('lock failed');
    lockError = null;

    const dying = outcome(pool.withPage(() => hung.promise));
    await jest.advanceTimersByTimeAsync(0);
    browsers.at(-1)?.die();
    expect((await dying).ok).toBe(false);

    const slow = [
      outcome(pool.withPage(() => hung.promise)),
      outcome(pool.withPage(() => hung.promise)),
    ];
    await jest.advanceTimersByTimeAsync(30_000);
    expect((await Promise.all(slow)).every((r) => !r.ok)).toBe(true);

    const gates = [deferred(), deferred(), deferred()];
    let open = 0;
    const calls = gates.map((gate) =>
      pool.withPage(async () => {
        open += 1;
        await gate.promise;
      }),
    );
    await jest.advanceTimersByTimeAsync(0);
    expect(open).toBe(2);
    gates.forEach((gate) => gate.resolve());
    await Promise.all(calls);
    expect(open).toBe(3);
    hung.resolve();
  });
});
