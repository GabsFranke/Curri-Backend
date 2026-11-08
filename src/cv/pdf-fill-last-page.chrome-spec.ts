import type { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import type { LoggerService } from '../logger/logger.service';
import { BrowserPoolService } from './browser-pool.service';
import { countPdfPages } from './pdf-page-count.util';
import { PdfGenerationService } from './pdf-generation.service';
import { StyleGenerationService } from './style-generation.service';
import type { StyleVariables } from './style-generation.service';

/**
 * Real Chrome, the real generatePdf. A template opts in to a container that
 * fills its last page with --cv-fill-last-page: 1 on .cv-container.
 */

// pdf-parse is CommonJS, loaded the same way as in template-preview.service.ts
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PDFParse } = require('pdf-parse') as {
  PDFParse: new (options: { data: Buffer }) => {
    getScreenshot(params: {
      desiredWidth: number;
      imageBuffer: boolean;
      imageDataUrl: boolean;
      partial?: number[];
    }): Promise<{ pages: { data: Uint8Array }[] }>;
    destroy(): Promise<void>;
  };
};

const configService = {
  get: (key: string) => process.env[key],
} as unknown as ConfigService;

const warn = jest.fn();
const logger = {
  log: () => undefined,
  warn: (message: unknown) => {
    warn(message);
  },
  error: () => undefined,
  debug: () => undefined,
} as unknown as LoggerService;

const variablesWithMargin = (margin: string): StyleVariables => ({
  typography: { fontFamily: { body: 'sans-serif' } },
  colors: { text: '#000000' },
  layout: {
    page: {
      margin_top: margin,
      margin_right: margin,
      margin_bottom: margin,
      margin_left: margin,
    },
  },
});

/** A container of the given content height with a red 10 mm marker at its bottom. */
const cvHtml = (contentMm: number) =>
  `<div class="cv-container"><div style="height:${contentMm}mm;background:#eeeeee"></div><div class="marker"></div></div>`;
const css = (opts: { fill: boolean; extra?: string }) =>
  `body{margin:0}.cv-container{position:relative;${
    opts.fill ? '--cv-fill-last-page:1;' : ''
  }${opts.extra ?? ''}}.marker{position:absolute;bottom:0;left:0;right:0;height:10mm;background:#ff0000}`;

describe('generatePdf with --cv-fill-last-page', () => {
  let pool: BrowserPoolService;
  let service: PdfGenerationService;

  beforeAll(() => {
    pool = new BrowserPoolService(configService, logger);
    service = new PdfGenerationService(
      logger,
      new StyleGenerationService(),
      pool,
    );
  });

  afterAll(async () => {
    await pool.onModuleDestroy();
  });

  beforeEach(() => {
    warn.mockClear();
  });

  const render = (
    contentMm: number,
    opts: { fill: boolean; extra?: string },
    margin = '0mm',
  ) =>
    service.generatePdf(
      cvHtml(contentMm),
      variablesWithMargin(margin),
      css(opts),
    );

  /** The pixel at the given distance above the bottom of the last page. */
  const pixelAboveBottom = async (pdf: Buffer, px: number) => {
    const pages = countPdfPages(pdf);
    const parser = new PDFParse({ data: pdf });
    try {
      const shots = await parser.getScreenshot({
        desiredWidth: 794,
        imageBuffer: true,
        imageDataUrl: false,
        partial: [pages],
      });
      const { data, info } = await sharp(Buffer.from(shots.pages[0].data))
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const y = info.height - 1 - px;
      const x = Math.floor(info.width / 2);
      const at = (y * info.width + x) * 3;
      return [data[at], data[at + 1], data[at + 2]];
    } finally {
      await parser.destroy();
    }
  };
  const isRed = ([r, g, b]: number[]) => r > 200 && g < 60 && b < 60;

  it('puts the marker at the bottom of the last page of a 2 page CV', async () => {
    const pdf = await render(400, { fill: true });

    expect(countPdfPages(pdf)).toBe(2);
    expect(isRed(await pixelAboveBottom(pdf, 5))).toBe(true);
    expect(isRed(await pixelAboveBottom(pdf, 20))).toBe(true);
  });

  it('puts the marker at the bottom of a 1 page CV with little content', async () => {
    const pdf = await render(60, { fill: true });

    expect(countPdfPages(pdf)).toBe(1);
    expect(isRed(await pixelAboveBottom(pdf, 5))).toBe(true);
  });

  it('puts the marker at the bottom of the page content area, margins and all', async () => {
    // 15 mm margins: 267 mm of content per page, about 57 px of margin below
    const pdf = await render(400, { fill: true }, '15mm');
    const margin = Math.round((15 / 25.4) * 96);

    expect(countPdfPages(pdf)).toBe(2);
    expect(isRed(await pixelAboveBottom(pdf, margin + 5))).toBe(true);
    expect(isRed(await pixelAboveBottom(pdf, margin - 10))).toBe(false);
  });

  it('allows for the padding and border of a content-box container', async () => {
    const pdf = await render(400, {
      fill: true,
      extra: 'box-sizing:content-box;padding:4mm;border:2px solid #000;',
    });

    expect(countPdfPages(pdf)).toBe(2);
    expect(warn).not.toHaveBeenCalled();
    expect(isRed(await pixelAboveBottom(pdf, 8))).toBe(true);
  });

  it('leaves the marker after the content without the property', async () => {
    const without = await render(400, { fill: false });
    const withIt = await render(400, { fill: true });

    expect(countPdfPages(without)).toBe(countPdfPages(withIt));
    expect(isRed(await pixelAboveBottom(without, 5))).toBe(false);
  });

  it.each([60, 266, 266.9, 267, 267.5, 400, 533, 534, 535])(
    'never adds a page when filling a %s mm CV',
    async (mm) => {
      const without = await render(mm + 10, { fill: false });
      const filled = await render(mm + 10, { fill: true });

      expect(countPdfPages(filled)).toBe(countPdfPages(without));
      expect(warn).not.toHaveBeenCalled();
    },
  );
});
