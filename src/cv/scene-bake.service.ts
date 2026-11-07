import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as puppeteer from 'puppeteer';

const ORIGIN = 'https://scene.invalid/';
const CACHE_LIMIT = 50;
const DRAW_LIMIT_MS = 5_000;
// three's entry file sits in its build folder, next to three.module.js
const THREE_BUILD = path.dirname(require.resolve('three'));

/** The page that runs scene.js and draws each spot to a PNG data URL. */
function pageHtml(colors: unknown): string {
  const colorsJson = JSON.stringify(colors ?? {}).replace(/</g, '\\u003c');
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"${ORIGIN}three/three.module.js"}}</script>
</head><body><script type="module">
const done = (r) => { window.__sceneResult = r; };
try {
  const THREE = await import('three');
  const { default: spots } = await import('${ORIGIN}scene.js');
  const colors = ${colorsJson};
  if (!spots || typeof spots !== 'object') throw new Error('scene.js must export default an object of spots');
  const names = Object.keys(spots);
  if (names.length === 0 || names.length > 4) throw new Error('scene.js must have 1 to 4 spots');
  const images = {};
  for (const name of names) {
    if (!/^[a-z0-9-]+$/.test(name)) throw new Error('bad spot name ' + name);
    const { width, height, draw } = spots[name];
    for (const v of [width, height]) if (!Number.isInteger(v) || v < 16 || v > 2400) throw new Error(name + ': width and height must be whole numbers from 16 to 2400');
    if (typeof draw !== 'function') throw new Error(name + ': draw must be a function');
    const canvas = document.createElement('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    const { scene, camera } = await draw({ THREE, renderer, colors, width, height });
    renderer.render(scene, camera);
    images[name] = canvas.toDataURL('image/png');
    renderer.dispose();
    renderer.forceContextLoss();
  }
  done({ images });
} catch (e) { done({ error: String(e && e.message || e) }); }
</script></body></html>`;
}

/**
 * Runs a template's scene.js (plain three.js) once in its own Chrome and
 * returns one PNG data URL per spot. The picture depends only on the scene
 * file and the template's colors, so the result is cached by those.
 */
@Injectable()
export class SceneBakeService implements OnModuleDestroy {
  private browser: puppeteer.Browser | null = null;
  private launching: Promise<puppeteer.Browser> | null = null;
  private readonly cache = new Map<string, Promise<Record<string, string>>>();

  constructor(private readonly configService: ConfigService) {}

  async onModuleDestroy(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    await browser?.close().catch(() => undefined);
  }

  async bake(
    sceneJs: string,
    colors: unknown,
  ): Promise<Record<string, string>> {
    const key = createHash('sha256')
      .update(`${sceneJs}\0${JSON.stringify(colors ?? {})}`)
      .digest('hex');
    const cached = this.cache.get(key);
    if (cached) return cached;

    const pending = this.run(sceneJs, colors);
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
      protocolTimeout: 15_000,
    };
    const executablePath = this.configService.get<string>(
      'PUPPETEER_EXECUTABLE_PATH',
    );
    if (executablePath) options.executablePath = executablePath;
    const browser = await puppeteer.launch(options);
    this.browser = browser;
    browser.on('disconnected', () => {
      if (this.browser === browser) this.browser = null;
    });
    return browser;
  }

  private async run(
    sceneJs: string,
    colors: unknown,
  ): Promise<Record<string, string>> {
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

      await page.setContent(pageHtml(colors), { waitUntil: 'load' });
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
                error?: string;
              };
            }
          ).__sceneResult,
      );
      if (result.error || !result.images) {
        throw new Error(result.error ?? 'Scene returned no images');
      }
      return result.images;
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
