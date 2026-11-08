import { createHash } from 'crypto';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as puppeteer from 'puppeteer';
import { readChromeMemoryMb } from './chrome-memory.util';
import {
  type BakedScenes,
  MAX_BAKED_BYTES,
  MAX_RESULT_CHARS,
  parseSceneResult,
  resultTooLargeMessage,
} from './scene-bake-result.util';

export { type BakedScenes, MAX_BAKED_BYTES };

const ORIGIN = 'https://scene.invalid/';
const CACHE_LIMIT = 50;
// Both draw limits are counted from when a bake starts running, not while it
// waits in the queue. A scene written for a user's template gets less time.
const DRAW_LIMIT_MS = 15_000;
export const UNTRUSTED_DRAW_LIMIT_MS = 8_000;
const POLL_MS = 100;
// One bake runs at a time, so a long backlog delays every 3D picture. Past
// these, a bake is refused at once and the page shows without its picture.
export const MAX_WAITING_BAKES = 16;
export const MAX_WAITING_UNTRUSTED_BAKES = 4;
// The bake Chrome shares the instance's memory with Node and the PDF Chromes,
// and the draw limit bounds time, not memory (Linux only: read from /proc)
export const BAKE_CHROME_LIMIT_MB = 800;
const MEMORY_WATCH_MS = 250;
const PAGE_CLOSE_LIMIT_MS = 5_000;
// Chrome closes after this long with no bake running or queued
const DEFAULT_IDLE_MS = 180_000;
// three's entry file sits in its build folder, next to three.module.js
const THREE_BUILD = path.dirname(require.resolve('three'));

/**
 * The page that runs scene.js and draws each spot to a PNG or JPEG data URL.
 * Each spot is drawn at its declared size times scale. A size is a number, or
 * a function of `{ variables, colors }` that returns one.
 */
function pageHtml(variables: unknown, scale: number): string {
  const variablesJson = JSON.stringify(variables ?? {}).replace(
    /</g,
    '\\u003c',
  );
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"${ORIGIN}three/three.module.js"}}</script>
</head><body><script type="module">
const done = (r) => {
  const el = document.createElement('script');
  el.type = 'application/json';
  el.id = 'scene-result';
  el.textContent = JSON.stringify(r);
  document.body.append(el);
};
try {
  const THREE = await import('three');
  const { default: spots } = await import('${ORIGIN}scene.js');
  const variables = ${variablesJson};
  const colors = variables.colors ?? {};
  const scale = ${scale};
  if (!spots || typeof spots !== 'object') throw new Error('scene.js must export default an object of spots');
  const names = Object.keys(spots);
  if (names.length === 0 || names.length > 4) throw new Error('scene.js must have 1 to 4 spots');
  const images = {};
  const spotInfo = {};
  for (const name of names) {
    if (!/^[a-z0-9-]+$/.test(name)) throw new Error('bad spot name ' + name);
    const spot = spots[name];
    const { draw, format = 'png', as = 'img' } = spot;
    // A size can follow the settings, so a box a setting resizes keeps its picture's proportions
    const sizeOf = (v) => (typeof v === 'function' ? v({ variables, colors }) : v);
    const width = sizeOf(spot.width);
    const height = sizeOf(spot.height);
    for (const v of [width, height]) if (!Number.isInteger(v) || v < 16 || v > 2400) throw new Error(name + ': width and height must be whole numbers from 16 to 2400');
    if (typeof draw !== 'function') throw new Error(name + ': draw must be a function');
    if (format !== 'png' && format !== 'jpeg') throw new Error(name + ': format must be png or jpeg');
    if (as !== 'img' && as !== 'background') throw new Error(name + ': as must be img or background');
    const w = Math.max(16, Math.round(width * scale));
    const h = Math.max(16, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    const { scene, camera } = await draw({ THREE, renderer, colors, variables, width: w, height: h, scale });
    renderer.render(scene, camera);
    images[name] = format === 'jpeg' ? canvas.toDataURL('image/jpeg', 0.9) : canvas.toDataURL('image/png');
    spotInfo[name] = { as, width: w, height: h };
    renderer.dispose();
    renderer.forceContextLoss();
  }
  done({ images, spots: spotInfo });
} catch (e) { done({ error: String(e && e.message || e) }); }
</script></body></html>`;
}

/**
 * Runs a template's scene.js (plain three.js) once in its own Chrome and
 * returns one PNG data URL per spot. The picture depends only on the scene
 * file and the template's style variables, so the result is cached by those.
 */
@Injectable()
export class SceneBakeService implements OnModuleDestroy {
  private browser: puppeteer.Browser | null = null;
  private launching: Promise<puppeteer.Browser> | null = null;
  private readonly cache = new Map<string, Promise<BakedScenes>>();
  // Bakes run one at a time: the end of the chain of those accepted so far
  private queue: Promise<unknown> = Promise.resolve();
  private readonly logger = new Logger(SceneBakeService.name);
  private loggedNoSandbox = false;
  // Bakes accepted and not yet finished: running or waiting in the queue
  private unfinished = 0;
  private unfinishedUntrusted = 0;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(private readonly configService: ConfigService) {}

  async onModuleDestroy(): Promise<void> {
    this.clearIdleTimer();
    const browser = this.browser;
    this.browser = null;
    await browser?.close().catch(() => undefined);
  }

  /**
   * Draws the scene's spots, each at its declared size times `scale`. Bakes
   * run one at a time, in the order they came. An `untrusted` scene gets a
   * shorter draw limit and is refused when Chrome runs without its sandbox.
   */
  async bake(
    sceneJs: string,
    variables: unknown,
    {
      scale = 1,
      untrusted = false,
    }: { scale?: number; untrusted?: boolean } = {},
  ): Promise<BakedScenes> {
    // Never run code a user could steer without Chrome's sandbox. A cached
    // result is only pictures, so this is checked before anything else.
    if (
      untrusted &&
      this.configService.get<string>('SCENE_BAKE_NO_SANDBOX') === 'true'
    ) {
      throw new Error(
        "This scene was written for a user's template, and the scene bake Chrome runs without its sandbox on this server (SCENE_BAKE_NO_SANDBOX=true), so it is not run.",
      );
    }
    const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const key = createHash('sha256')
      .update(`${sceneJs}\0${JSON.stringify(variables ?? {})}\0${factor}`)
      .digest('hex');
    const cached = this.cache.get(key);
    if (cached) return cached;

    if (
      this.unfinished >= MAX_WAITING_BAKES ||
      (untrusted && this.unfinishedUntrusted >= MAX_WAITING_UNTRUSTED_BAKES)
    ) {
      throw new Error(
        'The scene bake is busy: too many pictures are waiting to be drawn. Try again in a moment.',
      );
    }
    this.unfinished += 1;
    if (untrusted) this.unfinishedUntrusted += 1;
    this.clearIdleTimer();
    const pending = this.queue.then(() => {
      this.clearIdleTimer();
      return this.run(
        sceneJs,
        variables,
        factor,
        untrusted ? UNTRUSTED_DRAW_LIMIT_MS : DRAW_LIMIT_MS,
      );
    });
    this.queue = pending.catch(() => undefined);
    void pending
      .finally(() => {
        this.unfinished -= 1;
        if (untrusted) this.unfinishedUntrusted -= 1;
        this.armIdleTimer();
      })
      .catch(() => undefined);
    if (this.cache.size >= CACHE_LIMIT) {
      this.cache.delete(this.cache.keys().next().value as string);
    }
    this.cache.set(key, pending);
    // A failure is not kept
    pending.catch(() => {
      if (this.cache.get(key) === pending) this.cache.delete(key);
    });
    return pending;
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /** Closes Chrome after the idle time with nothing running or queued. */
  private armIdleTimer(): void {
    this.clearIdleTimer();
    if (this.unfinished > 0 || !this.browser) return;
    const configured = Number(
      this.configService.get<string>('SCENE_BAKE_IDLE_MS') ?? DEFAULT_IDLE_MS,
    );
    const idleMs =
      Number.isFinite(configured) && configured >= 0
        ? configured
        : DEFAULT_IDLE_MS;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.unfinished > 0) return;
      const browser = this.browser;
      if (!browser) return;
      this.browser = null;
      this.logger.log(`Closing the scene bake Chrome after ${idleMs} ms idle`);
      void browser.close().catch(() => undefined);
    }, idleMs);
    this.idleTimer.unref();
  }

  private async getBrowser(): Promise<puppeteer.Browser> {
    if (this.browser?.connected) return this.browser;
    this.launching ??= this.launch().finally(() => {
      this.launching = null;
    });
    return this.launching;
  }

  private async launch(): Promise<puppeteer.Browser> {
    const options: puppeteer.LaunchOptions = {
      headless: true,
      args: [
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--disable-dev-shm-usage',
      ],
      // A scene that never yields would otherwise hold a call for minutes
      protocolTimeout: 30_000,
    };
    const sandboxed =
      this.configService.get<string>('SCENE_BAKE_NO_SANDBOX') !== 'true';
    if (!sandboxed) {
      options.args!.push('--no-sandbox');
      if (!this.loggedNoSandbox) {
        this.loggedNoSandbox = true;
        this.logger.warn(
          "The scene bake Chrome runs without its sandbox (SCENE_BAKE_NO_SANDBOX=true): Docker's default seccomp profile blocks the namespaces the sandbox needs. It only runs the template's own scene.js, with no network.",
        );
      }
    }
    const executablePath = this.configService.get<string>(
      'PUPPETEER_EXECUTABLE_PATH',
    );
    if (executablePath) options.executablePath = executablePath;
    let browser: puppeteer.Browser;
    try {
      browser = await puppeteer.launch(options);
    } catch (error) {
      // The first line only says the launch failed; the reason (for example
      // "No usable sandbox!") is further down Chrome's stderr
      const message = error instanceof Error ? error.message : String(error);
      const reason =
        message.split('\n').find((line) => /sandbox|FATAL/i.test(line)) ??
        message.split('\n')[0];
      this.logger.error(
        `The scene bake Chrome did not start (sandbox ${sandboxed ? 'on' : 'off'}): ${reason.trim()}`,
      );
      throw error;
    }
    this.logger.log(
      `The scene bake Chrome started with its sandbox ${sandboxed ? 'on' : 'off'}`,
    );
    this.browser = browser;
    browser.on('disconnected', () => {
      if (this.browser === browser) this.browser = null;
    });
    return browser;
  }

  private async run(
    sceneJs: string,
    variables: unknown,
    scale: number,
    limitMs: number,
  ): Promise<BakedScenes> {
    const browser = await this.getBrowser();
    const before = new Set(await browser.pages());
    const page = await browser.newPage();
    let timedOut = false;
    let overMemoryMb = 0;
    const watch = this.watchMemory(browser, (mb) => {
      overMemoryMb = mb;
      this.dropBrowser(browser);
    });
    try {
      await page.setOfflineMode(true);
      await page.setRequestInterception(true);
      page.on('request', (request) => {
        const url = request.url();
        let body: string | Buffer | null = null;
        if (url === `${ORIGIN}scene.js`) {
          body = sceneJs;
        } else if (url.startsWith(`${ORIGIN}three/`)) {
          const file = path.join(
            THREE_BUILD,
            url.slice(`${ORIGIN}three/`.length),
          );
          if (
            /^three\.(module|core)\.js$/.test(path.basename(file)) &&
            fs.existsSync(file)
          ) {
            body = fs.readFileSync(file);
          }
        }
        if (body !== null) {
          void request
            .respond({
              status: 200,
              contentType: 'text/javascript',
              headers: { 'Access-Control-Allow-Origin': '*' },
              body,
            })
            .catch(() => undefined);
          return;
        }
        const allowed = url.startsWith('data:') || url === 'about:blank';
        void (allowed ? request.continue() : request.abort()).catch(
          () => undefined,
        );
      });

      const deadline = Date.now() + limitMs;
      const tooSlow = () => {
        timedOut = true;
        return new Error(
          `The scene took longer than ${limitMs / 1000} seconds to draw. Check for an endless loop, a draw() that never resolves, or heavy work at the top of scene.js.`,
        );
      };
      // A page stuck in a loop never answers: every call races the time left
      const within = <T>(promise: Promise<T>): Promise<T> => {
        promise.catch(() => undefined);
        const left = deadline - Date.now();
        if (left <= 0) return Promise.reject(tooSlow());
        let timer: NodeJS.Timeout;
        return Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(tooSlow()), left);
          }),
        ]).finally(() => clearTimeout(timer));
      };

      try {
        await within(
          page.setContent(pageHtml(variables, scale), {
            waitUntil: 'load',
            timeout: limitMs,
          }),
        );
      } catch (error) {
        if (error instanceof puppeteer.TimeoutError) throw tooSlow();
        throw error;
      }
      const text = await this.readResult(page, within, deadline, tooSlow);
      return parseSceneResult(text, scale);
    } catch (error) {
      // Killing Chrome fails the bake with a protocol error; say why instead
      if (overMemoryMb) {
        throw new Error(
          `The scene used too much memory: ${Math.round(overMemoryMb)} MB, over the ${BAKE_CHROME_LIMIT_MB} MB limit. Draw fewer or smaller meshes and pictures, and do not keep large arrays.`,
          { cause: error },
        );
      }
      throw error;
    } finally {
      if (watch) clearInterval(watch);
      // A renderer stuck in a loop is not stopped by closing its page or by a
      // polite Chrome close, and would keep burning CPU: kill the whole Chrome
      if (timedOut || overMemoryMb) this.dropBrowser(browser);
      else await this.closePages(browser, page, before);
    }
  }

  /**
   * Calls `onOver` once when the bake Chrome's processes together use more
   * than BAKE_CHROME_LIMIT_MB. Nothing is watched where /proc cannot be read.
   */
  private watchMemory(
    browser: puppeteer.Browser,
    onOver: (mb: number) => void,
  ): NodeJS.Timeout | undefined {
    const group = browser.process()?.pid;
    if (!group) return undefined;
    const timer = setInterval(() => {
      const mb = readChromeMemoryMb([group])?.get(group);
      if (mb === undefined) {
        clearInterval(timer);
        return;
      }
      if (mb > BAKE_CHROME_LIMIT_MB) {
        clearInterval(timer);
        this.logger.warn(
          `A scene took the bake Chrome to ${Math.round(mb)} MB, over ${BAKE_CHROME_LIMIT_MB} MB: killing it`,
        );
        onOver(mb);
      }
    }, MEMORY_WATCH_MS);
    timer.unref();
    return timer;
  }

  /**
   * Reads the result the page wrote, from an isolated world: the scene's code
   * runs in the page's own world and can change anything there, but not here.
   */
  private async readResult(
    page: puppeteer.Page,
    within: <T>(promise: Promise<T>) => Promise<T>,
    deadline: number,
    tooSlow: () => Error,
  ): Promise<string> {
    const session = await within(page.createCDPSession());
    try {
      const { frameTree } = await within(session.send('Page.getFrameTree'));
      const { executionContextId } = await within(
        session.send('Page.createIsolatedWorld', {
          frameId: frameTree.frame.id,
          worldName: 'scene-bake-reader',
        }),
      );
      const expression = `(() => {
        const el = document.getElementById('scene-result');
        if (!el) return null;
        const text = el.textContent || '';
        return text.length > ${MAX_RESULT_CHARS} ? { tooLong: text.length } : { text };
      })()`;
      for (;;) {
        const { result, exceptionDetails } = await within(
          session.send('Runtime.evaluate', {
            expression,
            contextId: executionContextId,
            returnByValue: true,
          }),
        );
        if (exceptionDetails)
          throw new Error('The scene page failed to answer');
        const value = result.value as
          { text: string } | { tooLong: number } | null;
        if (value && 'tooLong' in value) {
          throw new Error(resultTooLargeMessage(value.tooLong));
        }
        if (value) return value.text;
        if (deadline - Date.now() <= POLL_MS) throw tooSlow();
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    } finally {
      void session.detach().catch(() => undefined);
    }
  }

  /**
   * Closes the bake's page and any page the scene opened (Chrome allows
   * popups), so nothing outlives the bake. If a page will not close, drops the
   * whole Chrome.
   */
  private async closePages(
    browser: puppeteer.Browser,
    page: puppeteer.Page,
    before: Set<puppeteer.Page>,
  ): Promise<void> {
    const closing = (async () => {
      await page.close();
      for (const other of await browser.pages()) {
        if (!before.has(other)) await other.close();
      }
    })();
    closing.catch(() => undefined);
    // A close that hangs would hold the queue until the protocol timeout
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        closing,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('The scene page did not close')),
            PAGE_CLOSE_LIMIT_MS,
          );
        }),
      ]);
    } catch {
      this.dropBrowser(browser);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Kills Chrome and every process it started. The next bake starts a new one. */
  private dropBrowser(browser: puppeteer.Browser): void {
    if (this.browser === browser) this.browser = null;
    const child = browser.process();
    if (child?.pid) {
      try {
        if (process.platform === 'win32') {
          spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
        } else {
          // puppeteer starts Chrome as the leader of its own process group
          process.kill(-child.pid, 'SIGKILL');
        }
      } catch {
        child.kill('SIGKILL');
      }
    }
    void browser.close().catch(() => undefined);
  }
}
