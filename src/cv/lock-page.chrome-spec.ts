import * as http from 'http';
import type { AddressInfo } from 'net';
import * as puppeteer from 'puppeteer';
import type { Page } from 'puppeteer';
import sharp from 'sharp';
import type { ConfigService } from '@nestjs/config';
import type { LoggerService } from '../logger/logger.service';
import { HandlebarsService } from './handlebars.service';
import { PdfGenerationService } from './pdf-generation.service';
import { ThumbnailGenerationService } from './thumbnail-generation.service';
import { StyleGenerationService } from './style-generation.service';
import type { StyleVariables } from './style-generation.service';
import { BrowserPoolService } from './browser-pool.service';

/**
 * Real Chrome, real services, one shared browser pool. Template HTML must not
 * run code or reach the network: a local server counts every request that
 * gets through.
 */

const MAX_RENDER_MS = 30000;

type PageJob<T> = (page: Page) => Promise<T>;

const configService = {
  get: (key: string) => process.env[key],
} as unknown as ConfigService;

const logger = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as LoggerService;

const styleVariables: StyleVariables = {
  typography: { fontFamily: { body: "'Roboto', sans-serif" } },
  colors: { text: '#000000' },
  layout: {},
};

/** Strips the embedded @font-face rules, to render the same CV without the font. */
class NoFontStyleService extends StyleGenerationService {
  override generateCompleteCSS(vars: StyleVariables, baseCss: string): string {
    return super
      .generateCompleteCSS(vars, baseCss)
      .replace(/@font-face\{[^}]*\}/g, '');
  }
  override generatePdfCSS(vars: StyleVariables, baseCss: string): string {
    return super
      .generatePdfCSS(vars, baseCss)
      .replace(/@font-face\{[^}]*\}/g, '');
  }
}

describe('lockPage with real Chrome', () => {
  let server: http.Server;
  let port: number;
  let hits: string[] = [];
  let connections = 0;

  let pool: BrowserPoolService;

  const pdfService = (style = new StyleGenerationService()) =>
    new PdfGenerationService(logger, style, pool);
  const thumbnailService = (style = new StyleGenerationService()) =>
    new ThumbnailGenerationService(logger, style, pool);

  const hostileHtml = () => `
    <div>Hostile template</div>
    <script>fetch('http://127.0.0.1:${port}/script')</script>
    <img src="http://127.0.0.1:${port}/img">
    <img src=x onerror="fetch('http://127.0.0.1:${port}/onerror')">
    <div style="background: url(http://127.0.0.1:${port}/css); width: 20px; height: 20px"></div>
    <link rel=stylesheet href="http://127.0.0.1:${port}/link">
    <link rel=prefetch href="http://127.0.0.1:${port}/prefetch">
    <iframe src="data:text/html,%3Cscript%3Efetch('http://127.0.0.1:${port}/iframe')%3C/script%3E"></iframe>
  `;

  const timed = async <T>(run: () => Promise<T>) => {
    const start = Date.now();
    const result = await run();
    return { result, ms: Date.now() - start };
  };

  beforeAll(async () => {
    pool = new BrowserPoolService(configService, logger);
    server = http.createServer((req, res) => {
      hits.push(req.url ?? '');
      res.statusCode = 200;
      res.end('x');
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', () => resolve()),
    );
    port = (server.address() as AddressInfo).port;
    server.on('connection', () => {
      connections += 1;
    });
  });

  afterAll(async () => {
    await pool.onModuleDestroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    hits = [];
    connections = 0;
  });

  it('opens no connection at all for hostile markup that went through the real compile step', async () => {
    // Offline mode still lets preconnect and meta refresh open a socket, with
    // no request the counter above would see. The sanitizer in compile removes
    // those tags before Chrome ever gets them, and this is what proves it.
    const html = new HandlebarsService().compile(
      `${hostileHtml()}
        <link rel=preconnect href="http://127.0.0.1:${port}/preconnect">
        <link rel=dns-prefetch href="http://127.0.0.1:${port}/dns">
        <meta http-equiv=refresh content="0;url=http://127.0.0.1:${port}/refresh">`,
      {},
    );
    expect(html).not.toMatch(/<link|<meta|<script|onerror|<iframe/i);

    const pdf = await pdfService().generatePdf(html, styleVariables, 'body{}');
    expect(pdf.subarray(0, 4).toString('latin1')).toBe('%PDF');

    // A socket opened late would still count
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(connections).toBe(0);
    expect(hits).toEqual([]);
  });

  it('renders a PDF from hostile HTML without running a script or touching the network', async () => {
    const { result, ms } = await timed(() =>
      pdfService().generatePdf(hostileHtml(), styleVariables, 'body{}'),
    );

    expect(result.length).toBeGreaterThan(0);
    expect(result.subarray(0, 4).toString('latin1')).toBe('%PDF');
    expect(ms).toBeLessThan(MAX_RENDER_MS);
    expect(hits).toEqual([]);
  });

  it('renders a thumbnail from hostile HTML without running a script or touching the network', async () => {
    const { result, ms } = await timed(() =>
      thumbnailService().generateThumbnail(
        hostileHtml(),
        styleVariables,
        'body{}',
      ),
    );

    const meta = await sharp(result).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(600);
    expect(ms).toBeLessThan(MAX_RENDER_MS);
    expect(hits).toEqual([]);
  });

  it('still renders a data:image/png image', async () => {
    const red = await sharp({
      create: {
        width: 300,
        height: 300,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();
    const withImage = `<img src="data:image/png;base64,${red.toString('base64')}" width="300" height="300">`;
    const withoutImage = '<div style="width:300px;height:300px"></div>';

    const service = thumbnailService();
    const a = await service.generateThumbnail(
      withImage,
      styleVariables,
      'body{}',
    );
    const b = await service.generateThumbnail(
      withoutImage,
      styleVariables,
      'body{}',
    );

    expect(a.equals(b)).toBe(false);
    // The top-left of the page is the image: it is red, not white.
    const { data } = await sharp(a)
      .extract({ left: 20, top: 20, width: 10, height: 10 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(200);
    expect(data[1]).toBeLessThan(80);
    expect(hits).toEqual([]);
  });

  describe('embedded fonts', () => {
    const text =
      '<p style="font-size:48px;margin:0">Embedded font sample 0123</p>';
    const css = "body{font-family:'Roboto',sans-serif;margin:0}";

    it('load in a locked page', async () => {
      const style = new StyleGenerationService();
      const html = `<style>${style.generatePdfCSS(styleVariables, css)}</style>${text}`;
      const faces = await pool.withPage(async (page) => {
        await page.setContent(html, { waitUntil: 'load' });
        await page.waitForNetworkIdle();
        return page.evaluate(async () => {
          await document.fonts.ready;
          return Array.from(document.fonts).map((face) => ({
            family: face.family.replace(/["']/g, ''),
            status: face.status,
          }));
        });
      });
      // Only the weights the page uses are fetched; the one it needs must
      // have loaded from its data URL, and none may have errored.
      expect(
        faces.some(
          (face) => face.family === 'Roboto' && face.status === 'loaded',
        ),
      ).toBe(true);
      expect(faces.filter((face) => face.status === 'error')).toEqual([]);
    });

    it('change the rendered thumbnail compared with the same CV without them', async () => {
      const withFont = await thumbnailService().generateThumbnail(
        text,
        styleVariables,
        css,
      );
      const withoutFont = await thumbnailService(
        new NoFontStyleService(),
      ).generateThumbnail(text, styleVariables, css);

      expect(withFont.equals(withoutFont)).toBe(false);
    });

    it('change the rendered PDF compared with the same CV without them', async () => {
      const withFont = await pdfService().generatePdf(
        text,
        styleVariables,
        css,
      );
      const withoutFont = await pdfService(
        new NoFontStyleService(),
      ).generatePdf(text, styleVariables, css);

      // The PDF embeds the font program, so the embedded face makes different
      // bytes (and a larger file).
      expect(withFont.equals(withoutFont)).toBe(false);
    });
  });
});

describe('BrowserPoolService with real Chrome', () => {
  it('serves 6 PDF renders at once from one browser, every page locked, at most 3 open', async () => {
    const pool = new BrowserPoolService(configService, logger);
    const pdf = new PdfGenerationService(
      logger,
      new StyleGenerationService(),
      pool,
    );
    // `launch` is the pool's only way to start Chrome (puppeteer's own export
    // cannot be spied on).
    const launchSpy = jest.spyOn(
      pool as unknown as { launch: () => Promise<puppeteer.Browser> },
      'launch',
    );
    const original = pool.withPage.bind(pool) as <T>(
      fn: PageJob<T>,
    ) => Promise<T>;
    const lockedStates: boolean[] = [];
    let open = 0;
    let maxOpen = 0;
    jest.spyOn(pool, 'withPage').mockImplementation(<T>(fn: PageJob<T>) =>
      original<T>(async (page) => {
        lockedStates.push(page.isJavaScriptEnabled());
        open += 1;
        maxOpen = Math.max(maxOpen, open);
        try {
          return await fn(page);
        } finally {
          open -= 1;
        }
      }),
    );

    try {
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          pdf.generatePdf(`<p>CV number ${i}</p>`, styleVariables, 'body{}'),
        ),
      );

      for (const result of results) {
        expect(result.subarray(0, 4).toString('latin1')).toBe('%PDF');
      }
      expect(lockedStates).toEqual([false, false, false, false, false, false]);
      expect(maxOpen).toBeLessThanOrEqual(3);
      expect(launchSpy).toHaveBeenCalledTimes(1);
    } finally {
      launchSpy.mockRestore();
      await pool.onModuleDestroy();
    }
  });
});
