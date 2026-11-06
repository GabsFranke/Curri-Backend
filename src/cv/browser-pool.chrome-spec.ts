import type { ConfigService } from '@nestjs/config';
import type { Page } from 'puppeteer';
import type { LoggerService } from '../logger/logger.service';
import { BrowserPoolService } from './browser-pool.service';

/**
 * Real Chrome. A Chrome that dies under a job fails that job and no other,
 * and the pool starts a new one for the next job.
 */

const configService = {
  get: (key: string) => process.env[key],
} as unknown as ConfigService;
const warn = jest.fn();
const logger = {
  log: () => undefined,
  warn,
  error: () => undefined,
  debug: () => undefined,
} as unknown as LoggerService;

describe('BrowserPoolService with real Chrome', () => {
  let pool: BrowserPoolService;

  beforeEach(() => {
    warn.mockClear();
    pool = new BrowserPoolService(configService, logger);
  });

  afterEach(async () => {
    await pool.onModuleDestroy();
  });

  const chromePid = (page: Page) => page.browser().process()?.pid as number;

  it('fails the job on a killed Chrome, lets the job on the other Chrome finish, and serves the next job', async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const pids = new Map<string, number>();
    let bothRunning!: () => void;
    const running = new Promise<void>((resolve) => (bothRunning = resolve));
    const job = (html: string) =>
      pool.withPage(async (page) => {
        pids.set(html, chromePid(page));
        if (pids.size === 2) {
          bothRunning();
        }
        await page.setContent(html);
        await released;
        return page.title();
      });

    const doomed = job('<title>doomed</title>').then(
      (value) => ({ ok: true as const, value }),
      (error: Error) => ({ ok: false as const, error }),
    );
    const healthy = job('<title>healthy</title>');
    // A job that fails before both are running is the failure: say why at once,
    // not after the test's timeout.
    await Promise.race([
      running,
      healthy,
      doomed.then((result) => {
        if (!result.ok) throw result.error;
      }),
    ]);
    expect(new Set(pids.values()).size).toBe(2);

    process.kill(pids.get('<title>doomed</title>') as number, 'SIGKILL');
    const result = await doomed;
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.message).toMatch(/Chrome stopped/);

    release();
    await expect(healthy).resolves.toBe('healthy');
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/crashed/));

    // Both slots work again: the dead one starts a new Chrome
    const next = await Promise.all([
      pool.withPage(async (page) => {
        await page.setContent('<title>next</title>');
        return page.title();
      }),
      pool.withPage(async (page) => {
        await page.setContent('<title>after</title>');
        return page.title();
      }),
    ]);
    expect(next).toEqual(['next', 'after']);
  });
});
