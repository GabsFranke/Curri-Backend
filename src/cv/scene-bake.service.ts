import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as puppeteer from 'puppeteer';

/** One baked spot: its picture as a data URL, and how the page uses it. */
export type BakedScenes = Record<
  string,
  { url: string; as: 'img' | 'background' }
>;

const ORIGIN = 'https://scene.invalid/';
const CACHE_LIMIT = 50;
// Counted from when a bake starts running, not while it waits in the queue
const DRAW_LIMIT_MS = 15_000;
// Chrome closes after this long with no bake running or queued
const DEFAULT_IDLE_MS = 180_000;
// three's entry file sits in its build folder, next to three.module.js
const THREE_BUILD = path.dirname(require.resolve('three'));

/**
 * The page that runs scene.js and draws each spot to a PNG or JPEG data URL.
 * Each spot is drawn at its declared size times scale.
 */
function pageHtml(variables: unknown, scale: number): string {
  const variablesJson = JSON.stringify(variables ?? {}).replace(
    /</g,
    '\\u003c',
  );
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"${ORIGIN}three/three.module.js"}}</script>
</head><body><script type="module">
const done = (r) => { window.__sceneResult = r; };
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
  const kinds = {};
  for (const name of names) {
    if (!/^[a-z0-9-]+$/.test(name)) throw new Error('bad spot name ' + name);
    const { width, height, draw, format = 'png', as = 'img' } = spots[name];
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
    kinds[name] = as;
    renderer.dispose();
    renderer.forceContextLoss();
  }
  done({ images, kinds });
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
   * run one at a time, in the order they came.
   */
  async bake(
    sceneJs: string,
    variables: unknown,
    { scale = 1 }: { scale?: number } = {},
  ): Promise<BakedScenes> {
    const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const key = createHash('sha256')
      .update(`${sceneJs}\0${JSON.stringify(variables ?? {})}\0${factor}`)
      .digest('hex');
    const cached = this.cache.get(key);
    if (cached) return cached;

    this.unfinished += 1;
    this.clearIdleTimer();
    const pending = this.queue.then(() => {
      this.clearIdleTimer();
      return this.run(sceneJs, variables, factor);
    });
    this.queue = pending.catch(() => undefined);
    void pending
      .finally(() => {
        this.unfinished -= 1;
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
  ): Promise<BakedScenes> {
    const browser = await this.getBrowser();
    const page = await browser.newPage();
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

      await page.setContent(pageHtml(variables, scale), { waitUntil: 'load' });
      await page.waitForFunction(
        () => (window as unknown as { __sceneResult?: unknown }).__sceneResult,
        { timeout: DRAW_LIMIT_MS },
      );
      const result = await page.evaluate(
        () =>
          (
            window as unknown as {
              __sceneResult: {
                images?: Record<string, string>;
                kinds?: Record<string, 'img' | 'background'>;
                error?: string;
              };
            }
          ).__sceneResult,
      );
      if (result.error || !result.images || !result.kinds) {
        throw new Error(result.error ?? 'Scene returned no images');
      }
      const baked: BakedScenes = {};
      for (const [name, url] of Object.entries(result.images)) {
        baked[name] = { url, as: result.kinds[name] };
      }
      return baked;
    } finally {
      await page.close().catch(() => {
        // A stuck page: drop the whole Chrome, the next bake starts a new one
        const stuck = this.browser;
        this.browser = null;
        void stuck?.close().catch(() => undefined);
      });
    }
  }
}
