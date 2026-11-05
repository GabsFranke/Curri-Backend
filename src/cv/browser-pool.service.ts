import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as puppeteer from 'puppeteer';
import { LoggerService } from '../logger/logger.service';
import { readChromeMemoryMb } from './chrome-memory.util';
import { lockPage } from './lock-page.util';

const MAX_CHROMES = 2;
const IDLE_CLOSE_MS = 60_000;
const CHROME_LIMIT_MB = 700;
// Node plus every Chrome. Assumes the 2 Gi memory limit of the service in
// cloudbuild.yaml, with room left for the system.
const TOTAL_LIMIT_MB = 1700;
const JOB_LIMIT_MS = 30_000;
const SLOT_WAIT_LIMIT_MS = 120_000;
const CONTEXT_CLOSE_MS = 3_000;
const WATCH_INTERVAL_MS = 500;

/** One Chrome, started on first use, running one job at a time. */
interface Slot {
  browser: puppeteer.Browser | null;
  // Fails the job running on this slot, when there is one.
  fail: ((error: Error) => void) | null;
}

interface Waiter {
  grant: (slot: Slot) => void;
  reject: (error: Error) => void;
}

/**
 * Up to MAX_CHROMES headless Chromes for PDF, thumbnail and template renders,
 * one job at a time on each, so a page that eats memory or hangs takes down
 * only its own Chrome. Chrome's gpu process is shared by every browser context
 * in a Chrome, so separate contexts alone cannot contain a bad page. Further
 * calls wait in order. A Chrome starts on first use and all close after
 * IDLE_CLOSE_MS with no job running, so an idle instance holds no memory.
 */
@Injectable()
export class BrowserPoolService implements OnModuleDestroy {
  private readonly slots: Slot[] = Array.from({ length: MAX_CHROMES }, () => ({
    browser: null,
    fail: null,
  }));
  private readonly free: Slot[] = [...this.slots];
  private readonly waiting: Waiter[] = [];
  // Chromes we closed or killed on purpose, so their exit is not a crash.
  private readonly retired = new WeakSet<puppeteer.Browser>();
  private idleTimer: NodeJS.Timeout | null = null;
  private watchdog: NodeJS.Timeout | null = null;
  private memoryWarned = false;
  private stopped = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Runs `fn` on a fresh locked page in its own browser context and always
   * closes it. The call fails, with the reason in the message, if its Chrome
   * dies, takes longer than JOB_LIMIT_MS or uses too much memory, and the next
   * call starts a new Chrome.
   */
  async withPage<T>(fn: (page: puppeteer.Page) => Promise<T>): Promise<T> {
    const slot = await this.takeSlot();
    try {
      const browser = await this.chromeFor(slot);
      return await this.run(slot, browser, fn);
    } finally {
      this.giveSlot(slot);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    this.clearIdleTimer();
    this.stopWatchdog();
    for (const waiter of this.waiting.splice(0)) {
      waiter.reject(new Error('The server is shutting down'));
    }
    await this.closeAll();
  }

  /** Memory in MB of Node and of each Chrome's process group, null if unreadable. */
  protected sampleMemory(
    groups: number[],
  ): { nodeMb: number; chromeMb: Map<number, number> } | null {
    const chromeMb = readChromeMemoryMb(groups);
    return (
      chromeMb && { nodeMb: process.memoryUsage().rss / 1048576, chromeMb }
    );
  }

  private async run<T>(
    slot: Slot,
    browser: puppeteer.Browser,
    fn: (page: puppeteer.Page) => Promise<T>,
  ): Promise<T> {
    let fail!: (error: Error) => void;
    const failed = new Promise<never>((_, reject) => {
      fail = reject;
    });
    const onDisconnect = () =>
      fail(new Error('Chrome stopped while rendering'));
    // Puppeteer's `once` wraps the handler, so only `on` can be taken off again.
    browser.on('disconnected', onDisconnect);
    slot.fail = fail;
    const limit = setTimeout(
      () =>
        this.abort(
          slot,
          `Rendering took longer than ${JOB_LIMIT_MS / 1000} seconds`,
        ),
      JOB_LIMIT_MS,
    );
    const contextReady = browser.createBrowserContext();
    const work = (async () => {
      const page = await (await contextReady).newPage();
      // A page that cannot be locked never reaches fn.
      await lockPage(page);
      return fn(page);
    })();
    // If a failure wins the race, a later failure of these is expected.
    contextReady.catch(() => undefined);
    work.catch(() => undefined);
    try {
      return await Promise.race([work, failed]);
    } finally {
      clearTimeout(limit);
      browser.off('disconnected', onDisconnect);
      slot.fail = null;
      await this.closeContext(slot, browser, contextReady);
    }
  }

  /** Closes the job's context, and kills the Chrome if that takes too long. */
  private async closeContext(
    slot: Slot,
    browser: puppeteer.Browser,
    contextReady: Promise<puppeteer.BrowserContext>,
  ): Promise<void> {
    // A dead or killed Chrome took its contexts with it.
    if (!browser.connected || this.retired.has(browser)) {
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    const closed = await Promise.race([
      contextReady
        .then((context) => context.close())
        .then(
          () => true,
          (error: Error) => {
            this.logger.warn(
              `Could not close a Chrome context: ${error.message}`,
            );
            return true;
          },
        ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(resolve, CONTEXT_CLOSE_MS, false);
      }),
    ]);
    clearTimeout(timer);
    if (!closed) {
      this.logger.warn(
        'A Chrome context did not close in time, killing Chrome',
      );
      this.abort(slot, 'Chrome did not close the page in time');
    }
  }

  private takeSlot(): Promise<Slot> {
    if (this.stopped) {
      return Promise.reject(new Error('The server is shutting down'));
    }
    this.clearIdleTimer();
    // Prefer a Chrome that is already running to starting a second one.
    const index = Math.max(
      this.free.findIndex((free) => free.browser),
      0,
    );
    const slot = this.free.splice(index, 1)[0];
    if (slot) {
      this.startWatchdog();
      return Promise.resolve(slot);
    }
    return new Promise<Slot>((resolve, reject) => {
      const since = Date.now();
      const timer = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(waiter), 1);
        reject(
          new Error('Too many renders are waiting, try again in a moment'),
        );
      }, SLOT_WAIT_LIMIT_MS);
      const waiter: Waiter = {
        grant: (granted) => {
          clearTimeout(timer);
          const waited = Date.now() - since;
          if (waited > 1000) {
            this.logger.log(`A render waited for a Chrome slot ${waited} ms`);
          }
          resolve(granted);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      this.waiting.push(waiter);
    });
  }

  private giveSlot(slot: Slot): void {
    // Hand the slot straight to the next waiter, so order is kept.
    const next = this.waiting.shift();
    if (next) {
      next.grant(slot);
      return;
    }
    this.free.push(slot);
    if (this.free.length === this.slots.length) {
      this.stopWatchdog();
      this.startIdleTimer();
    }
  }

  private startIdleTimer(): void {
    this.clearIdleTimer();
    if (this.stopped) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.logger.log('Closing idle Puppeteer browsers...');
      void this.closeAll();
    }, IDLE_CLOSE_MS);
    // An idle timer must not keep the process alive.
    this.idleTimer.unref();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private startWatchdog(): void {
    if (this.watchdog) {
      return;
    }
    this.watchdog = setInterval(() => this.watch(), WATCH_INTERVAL_MS);
    this.watchdog.unref();
    // Looks at once too, so a missing /proc is reported at the first job.
    this.watch();
  }

  private stopWatchdog(): void {
    if (this.watchdog) {
      clearInterval(this.watchdog);
      this.watchdog = null;
    }
  }

  /** Kills a Chrome over its own limit, then the largest if all together are over theirs. */
  private watch(): void {
    const running = this.slots.flatMap((slot) => {
      const pid = slot.browser?.process()?.pid;
      return pid ? [{ slot, pid }] : [];
    });
    const groups = running.map(({ pid }) => pid);
    const sample = this.sampleMemory(groups);
    if (!sample) {
      if (!this.memoryWarned) {
        this.memoryWarned = true;
        this.logger.warn(
          'Cannot read memory from /proc, so Chrome is not protected from a page that uses too much memory',
        );
      }
      return;
    }
    let total = sample.nodeMb;
    const kept: Array<{ slot: Slot; mb: number }> = [];
    for (const { slot, pid } of running) {
      const mb = sample.chromeMb.get(pid) ?? 0;
      if (mb > CHROME_LIMIT_MB) {
        this.logger.warn(`Chrome used ${Math.round(mb)} MB, killing it`);
        this.abort(slot, 'The page used too much memory to render');
      } else {
        total += mb;
        kept.push({ slot, mb });
      }
    }
    if (total > TOTAL_LIMIT_MB && kept.length > 0) {
      const largest = kept.reduce((a, b) => (b.mb > a.mb ? b : a));
      this.logger.warn(
        `Node and Chrome used ${Math.round(total)} MB, killing the largest Chrome (${Math.round(largest.mb)} MB)`,
      );
      this.abort(largest.slot, 'The server ran out of memory while rendering');
    }
  }

  /** Kills the slot's Chrome and fails the job running on it, if any. */
  private abort(slot: Slot, reason: string): void {
    // Fail the job first, so it reports why and not that Chrome went away.
    slot.fail?.(new Error(reason));
    const browser = slot.browser;
    if (!browser) {
      return;
    }
    this.retired.add(browser);
    slot.browser = null;
    const child = browser.process();
    try {
      // Chrome starts in its own process group on Linux, with its helpers.
      if (process.platform === 'linux' && child?.pid) {
        process.kill(-child.pid, 'SIGKILL');
      } else {
        child?.kill('SIGKILL');
      }
    } catch {
      // Already gone.
    }
  }

  private chromeFor(slot: Slot): Promise<puppeteer.Browser> {
    if (slot.browser?.connected) {
      return Promise.resolve(slot.browser);
    }
    if (this.stopped) {
      return Promise.reject(new Error('The server is shutting down'));
    }
    return this.launch().then(async (browser) => {
      if (this.stopped) {
        // Shut down while Chrome was starting.
        this.retired.add(browser);
        await browser.close().catch(() => undefined);
        throw new Error('The server is shutting down');
      }
      slot.browser = browser;
      browser.on('disconnected', () => {
        // Forget a dead Chrome so the next call starts a new one.
        if (slot.browser === browser) {
          slot.browser = null;
        }
        if (!this.retired.has(browser)) {
          this.logger.warn('Chrome crashed');
        }
      });
      return browser;
    });
  }

  private async launch(): Promise<puppeteer.Browser> {
    this.logger.log('Launching Puppeteer browser...');
    const launchOptions: puppeteer.LaunchOptions = {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--disable-gpu',
      ],
      protocolTimeout: 60000,
      timeout: 60000, // Increase timeout to 60 seconds for Cloud Run
    };

    const executablePath = this.configService.get<string>(
      'PUPPETEER_EXECUTABLE_PATH',
    );
    if (executablePath) {
      launchOptions.executablePath = executablePath;
      this.logger.log(`Using Puppeteer executable path: ${executablePath}`);
    } else {
      this.logger.warn('PUPPETEER_EXECUTABLE_PATH not set, using default');
    }

    this.logger.log(
      `Launching browser with options: ${JSON.stringify({ ...launchOptions, args: launchOptions.args })}`,
    );
    return puppeteer.launch(launchOptions);
  }

  private async closeAll(): Promise<void> {
    await Promise.all(
      this.slots.map(async (slot) => {
        const browser = slot.browser;
        slot.browser = null;
        if (browser) {
          this.retired.add(browser);
          await browser.close().catch(() => undefined);
        }
      }),
    );
  }
}
