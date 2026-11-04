import { EventEmitter } from 'events';
import type { ConfigService } from '@nestjs/config';
import * as puppeteer from 'puppeteer';
import type { LoggerService } from '../logger/logger.service';
import { BrowserPoolService } from './browser-pool.service';

jest.mock('puppeteer', () => ({ launch: jest.fn() }));

class FakePage {
  closed = false;
  setJavaScriptEnabled = jest.fn().mockResolvedValue(undefined);
  setOfflineMode = jest.fn().mockResolvedValue(undefined);
  setRequestInterception = jest.fn().mockResolvedValue(undefined);
  on = jest.fn();
  close = jest.fn().mockImplementation(() => {
    this.closed = true;
    return Promise.resolve();
  });
}

class FakeBrowser extends EventEmitter {
  pages: FakePage[] = [];
  close = jest.fn().mockImplementation(() => {
    this.emit('disconnected');
    return Promise.resolve();
  });
  newPage = jest.fn().mockImplementation(() => {
    const page = new FakePage();
    this.pages.push(page);
    return Promise.resolve(page);
  });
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

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('BrowserPoolService', () => {
  const launch = puppeteer.launch as jest.Mock;
  let browsers: FakeBrowser[];
  let configValue: string | undefined;
  let pool: BrowserPoolService;

  const configService = {
    get: jest.fn((key: string) =>
      key === 'PUPPETEER_EXECUTABLE_PATH' ? configValue : undefined,
    ),
  } as unknown as ConfigService;
  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;

  beforeEach(() => {
    browsers = [];
    configValue = undefined;
    launch.mockReset();
    launch.mockImplementation(() => {
      const browser = new FakeBrowser();
      browsers.push(browser);
      return Promise.resolve(browser);
    });
    pool = new BrowserPoolService(configService, logger);
  });

  afterEach(async () => {
    jest.useRealTimers();
    await pool.onModuleDestroy();
  });

  it('locks the page, runs the function and closes the page', async () => {
    const result = await pool.withPage((page) => {
      const fake = page as unknown as FakePage;
      expect(fake.setJavaScriptEnabled).toHaveBeenCalledWith(false);
      expect(fake.setOfflineMode).toHaveBeenCalledWith(true);
      expect(fake.setRequestInterception).toHaveBeenCalledWith(true);
      return Promise.resolve('done');
    });

    expect(result).toBe('done');
    expect(browsers[0].pages[0].closed).toBe(true);
  });

  it('launches with the headless args and the executable path from config', async () => {
    configValue = '/custom/chrome';
    await pool.withPage(() => Promise.resolve());

    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining({
        headless: true,
        executablePath: '/custom/chrome',
        args: expect.arrayContaining(['--no-sandbox', '--disable-gpu']),
      }),
    );
  });

  it('runs at most 3 pages at once', async () => {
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
    expect(open).toBe(3);
    expect(browsers[0].pages).toHaveLength(3);

    gates.forEach((gate) => gate.resolve());
    await Promise.all(calls);
    expect(maxOpen).toBe(3);
    expect(browsers[0].pages).toHaveLength(5);
    expect(browsers[0].pages.every((page) => page.closed)).toBe(true);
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
    expect(started).toEqual([0, 1, 2]);

    gates[1].resolve();
    await flush();
    expect(started).toEqual([0, 1, 2, 3]);

    gates[3].resolve();
    gates[0].resolve();
    await flush();
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);

    gates[2].resolve();
    gates[4].resolve();
    gates[5].resolve();
    await Promise.all(calls);
  });

  it('closes the page of a failing call and frees its slot for the queue', async () => {
    const gates = Array.from({ length: 3 }, () => deferred());
    const failing = pool.withPage(async () => {
      await gates[0].promise;
      throw new Error('render failed');
    });
    const others = [1, 2].map((i) => pool.withPage(() => gates[i].promise));
    const queued = [
      pool.withPage(() => Promise.resolve('a')),
      pool.withPage(() => Promise.resolve('b')),
    ];
    const failingResult = failing.catch((error: Error) => error);

    await flush();
    gates[0].resolve();
    expect((await failingResult).message).toBe('render failed');
    expect(browsers[0].pages[0].closed).toBe(true);

    // Both queued calls still run, even though one slot went to a failure
    gates[1].resolve();
    gates[2].resolve();
    expect(await Promise.all(queued)).toEqual(['a', 'b']);
    await Promise.all(others);
  });

  it('keeps serving the queue when a call fails at page setup', async () => {
    const failing = pool.withPage(() => Promise.resolve());
    await failing;
    browsers[0].newPage.mockRejectedValueOnce(new Error('no page'));

    await expect(pool.withPage(() => Promise.resolve())).rejects.toThrow(
      'no page',
    );
    await expect(pool.withPage(() => Promise.resolve('ok'))).resolves.toBe(
      'ok',
    );
  });

  it('launches one Chrome for calls that arrive together', async () => {
    await Promise.all([
      pool.withPage(() => Promise.resolve()),
      pool.withPage(() => Promise.resolve()),
      pool.withPage(() => Promise.resolve()),
    ]);

    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('retries the launch on the next call after a failed launch', async () => {
    launch.mockRejectedValueOnce(new Error('no chrome'));

    await expect(pool.withPage(() => Promise.resolve())).rejects.toThrow(
      'no chrome',
    );
    await expect(pool.withPage(() => Promise.resolve('ok'))).resolves.toBe(
      'ok',
    );
    expect(launch).toHaveBeenCalledTimes(2);
  });

  describe('idle close', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    it('closes Chrome after 60 seconds with no page open, and starts it again on the next call', async () => {
      await pool.withPage(() => Promise.resolve());

      jest.advanceTimersByTime(59_000);
      expect(browsers[0].close).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1_000);
      expect(browsers[0].close).toHaveBeenCalledTimes(1);

      await pool.withPage(() => Promise.resolve());
      expect(launch).toHaveBeenCalledTimes(2);
    });

    it('does not close Chrome while a page is open, and counts from the last page closing', async () => {
      const gate = deferred();
      const open = pool.withPage(() => gate.promise);
      await jest.advanceTimersByTimeAsync(120_000);
      expect(browsers[0].close).not.toHaveBeenCalled();

      gate.resolve();
      await open;
      jest.advanceTimersByTime(59_000);
      expect(browsers[0].close).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1_000);
      expect(browsers[0].close).toHaveBeenCalledTimes(1);
    });

    it('restarts the countdown when a call arrives before it ends', async () => {
      await pool.withPage(() => Promise.resolve());
      jest.advanceTimersByTime(50_000);
      await pool.withPage(() => Promise.resolve());
      jest.advanceTimersByTime(50_000);

      expect(browsers[0].close).not.toHaveBeenCalled();
      expect(launch).toHaveBeenCalledTimes(1);
    });

    it('does not keep the process alive', async () => {
      const spy = jest.spyOn(global, 'setTimeout');
      await pool.withPage(() => Promise.resolve());

      const timer = spy.mock.results.at(-1)?.value as {
        hasRef: () => boolean;
      };
      spy.mockRestore();
      expect(timer.hasRef()).toBe(false);
    });
  });

  describe('when Chrome dies', () => {
    it('fails the calls in flight instead of hanging, and launches again on the next call', async () => {
      const gate = deferred();
      const inFlight = pool.withPage(() => gate.promise);
      const caught = inFlight.catch((error: Error) => error);
      await flush();

      browsers[0].emit('disconnected');

      expect(((await caught) as Error).message).toMatch(/disconnected/);
      await expect(pool.withPage(() => Promise.resolve('ok'))).resolves.toBe(
        'ok',
      );
      expect(launch).toHaveBeenCalledTimes(2);
      expect(browsers[1].pages).toHaveLength(1);
    });

    it('frees the slots of the calls it failed', async () => {
      const gates = Array.from({ length: 3 }, () => deferred());
      const caught = gates.map((gate) =>
        pool.withPage(() => gate.promise).catch((error: Error) => error),
      );
      const queued = pool.withPage(() => Promise.resolve('after'));
      await flush();

      browsers[0].emit('disconnected');

      expect(await queued).toBe('after');
      expect((await Promise.all(caught)).every((e) => e instanceof Error)).toBe(
        true,
      );
    });
  });

  it('closes Chrome on module destroy', async () => {
    await pool.withPage(() => Promise.resolve());

    await pool.onModuleDestroy();

    expect(browsers[0].close).toHaveBeenCalledTimes(1);
  });
});
