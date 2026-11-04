import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as puppeteer from 'puppeteer';
import { LoggerService } from '../logger/logger.service';
import { lockPage } from './lock-page.util';

const MAX_PAGES = 3;
const IDLE_CLOSE_MS = 60_000;

/**
 * One shared headless Chrome per instance for PDF, thumbnail and template
 * renders. It starts on first use, serves at most MAX_PAGES pages at once
 * (further calls wait in order) and closes after IDLE_CLOSE_MS with no page
 * open, so an idle instance does not hold Chrome's memory.
 */
@Injectable()
export class BrowserPoolService implements OnModuleDestroy {
  private browser: puppeteer.Browser | null = null;
  private launching: Promise<puppeteer.Browser> | null = null;
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Runs `fn` on a fresh locked page and always closes the page. If Chrome
   * dies while `fn` runs, the call fails instead of hanging, and the next call
   * starts a new Chrome.
   */
  async withPage<T>(fn: (page: puppeteer.Page) => Promise<T>): Promise<T> {
    await this.acquireSlot();
    try {
      const browser = await this.getBrowser();
      let onDisconnect!: () => void;
      const lost = new Promise<never>((_, reject) => {
        onDisconnect = () =>
          reject(new Error('Chrome disconnected while rendering'));
        browser.once('disconnected', onDisconnect);
      });
      const work = (async () => {
        const page = await browser.newPage();
        try {
          await lockPage(page);
          return await fn(page);
        } finally {
          // The page is already gone when Chrome died; nothing to close then.
          await page.close().catch(() => undefined);
        }
      })();
      // If the disconnect wins the race, a later failure of `work` is expected.
      work.catch(() => undefined);
      try {
        return await Promise.race([work, lost]);
      } finally {
        browser.off('disconnected', onDisconnect);
      }
    } finally {
      this.releaseSlot();
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.clearIdleTimer();
    const pending = this.launching;
    if (pending) {
      await pending.catch(() => undefined);
    }
    await this.closeBrowser();
  }

  private acquireSlot(): Promise<void> {
    this.clearIdleTimer();
    if (this.active < MAX_PAGES) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.waiting.push(resolve);
    });
  }

  private releaseSlot(): void {
    // Hand the slot straight to the next waiter, so order is kept.
    const next = this.waiting.shift();
    if (next) {
      next();
      return;
    }
    this.active -= 1;
    if (this.active === 0) {
      this.startIdleTimer();
    }
  }

  private startIdleTimer(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.active === 0) {
        this.logger.log('Closing idle Puppeteer browser...');
        void this.closeBrowser();
      }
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

  private getBrowser(): Promise<puppeteer.Browser> {
    if (this.browser) {
      return Promise.resolve(this.browser);
    }
    // Calls arriving together share one launch.
    this.launching ??= this.launch().finally(() => {
      this.launching = null;
    });
    return this.launching;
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
    const browser = await puppeteer.launch(launchOptions);
    this.browser = browser;
    browser.once('disconnected', () => {
      // Forget a dead Chrome so the next call starts a new one.
      if (this.browser === browser) {
        this.browser = null;
      }
    });
    return browser;
  }

  private async closeBrowser(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    if (browser) {
      await browser.close().catch(() => undefined);
    }
  }
}
