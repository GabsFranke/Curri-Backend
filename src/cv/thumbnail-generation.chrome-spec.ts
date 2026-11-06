import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import type { ConfigService } from '@nestjs/config';
import type { LoggerService } from '../logger/logger.service';
import type { PrismaService } from '../database/prisma.service';
import { BrowserPoolService } from './browser-pool.service';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';
import { HandlebarsService } from './handlebars.service';
import { PdfGenerationService } from './pdf-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { TemplateCompositionService } from './template-composition.service';
import { ThumbnailGenerationService } from './thumbnail-generation.service';
import type { TemplateParts } from './template-check.service';

// pdf-parse is CommonJS, loaded the same way as in template-preview.service.ts
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PDFParse } = require('pdf-parse') as {
  PDFParse: new (options: { data: Buffer }) => {
    getScreenshot: (options: {
      desiredWidth: number;
      imageBuffer: boolean;
      imageDataUrl: boolean;
      partial: number[];
    }) => Promise<{ pages: { data: Uint8Array }[] }>;
    destroy: () => Promise<void>;
  };
};

const configService = {
  get: (key: string) => process.env[key],
} as unknown as ConfigService;
const logger = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as LoggerService;

const templatesDir = path.join(
  __dirname,
  '..',
  '..',
  'prisma',
  'seed_data',
  'templates',
);
const seedKeys = fs
  .readdirSync(templatesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .filter((name) => fs.existsSync(path.join(templatesDir, name, 'index.ts')));

const loadSeed = (key: string): TemplateParts => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(path.join(templatesDir, key, 'index.ts')) as Record<
    string,
    TemplateParts | undefined
  >;
  const seed = Object.values(mod).find((v) => v && v.sections);
  if (!seed) throw new Error(`No template data exported by seed ${key}`);
  return seed;
};

const WIDTH = 42;
const HEIGHT = 59;

/** The image as small grey pixels, so two renders compare by their shapes, not their type. */
const greys = (image: Buffer | Uint8Array) =>
  sharp(Buffer.from(image))
    .resize(WIDTH, HEIGHT, { fit: 'fill' })
    .flatten({ background: '#ffffff' })
    .greyscale()
    .raw()
    .toBuffer();

/**
 * A card and the first page of the PDF show the same design. A template may
 * paint a column on the page canvas, as the template-design skill teaches, and
 * the card has to show it: this is what makes the check per template and not
 * per colour.
 */
describe('template card image on the seeded templates', () => {
  let pool: BrowserPoolService;
  let thumbnails: ThumbnailGenerationService;
  let pdfs: PdfGenerationService;
  let composition: TemplateCompositionService;
  let handlebars: HandlebarsService;

  beforeAll(() => {
    pool = new BrowserPoolService(configService, logger);
    handlebars = new HandlebarsService();
    const style = new StyleGenerationService();
    composition = new TemplateCompositionService(
      null as unknown as PrismaService,
      handlebars,
      style,
    );
    thumbnails = new ThumbnailGenerationService(logger, style, pool);
    pdfs = new PdfGenerationService(logger, style, pool);
  });

  afterAll(async () => {
    await pool.onModuleDestroy();
  });

  const card = (seed: TemplateParts) => {
    const source = composition.composeFromParts(
      seed.layout_html,
      seed.sections,
    );
    const html = handlebars.compile(source, DEFAULT_PLACEHOLDER_DATA);
    const css = [
      seed.global_css ?? '',
      ...Object.values(seed.section_css ?? {}),
    ].join('\n');
    return { html, css };
  };

  it('paints the sidebar of The Executive, which sits on the page canvas', async () => {
    const seed = loadSeed('the-executive');
    const { html, css } = card(seed);
    const image = await thumbnails.generateThumbnail(
      html,
      seed.style_variables,
      css,
      { width: 480, height: 679 },
    );
    const { data, info } = await sharp(image)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    // The sidebar's left edge, halfway down: its padding, so no text.
    const at =
      (Math.round(info.height / 2) * info.width +
        Math.round(info.width * 0.02)) *
      info.channels;
    const [red, green, blue] = [data[at], data[at + 1], data[at + 2]];
    // #151F2E, the template's colors.background.sidebar.
    expect(Math.abs(red - 0x15)).toBeLessThanOrEqual(6);
    expect(Math.abs(green - 0x1f)).toBeLessThanOrEqual(6);
    expect(Math.abs(blue - 0x2e)).toBeLessThanOrEqual(6);
  });

  it.each(seedKeys)(
    '%s: the card shows the same page as the PDF',
    async (key) => {
      const seed = loadSeed(key);
      const { html, css } = card(seed);
      const image = await thumbnails.generateThumbnail(
        html,
        seed.style_variables,
        css,
        { width: 480, height: 679 },
      );
      const pdf = await pdfs.generatePdf(html, seed.style_variables, css);
      const parser = new PDFParse({ data: pdf });
      let firstPage: Uint8Array;
      try {
        const shots = await parser.getScreenshot({
          desiredWidth: 480,
          imageBuffer: true,
          imageDataUrl: false,
          partial: [1],
        });
        firstPage = shots.pages[0].data;
      } finally {
        await parser.destroy();
      }

      const a = await greys(image);
      const b = await greys(firstPage);
      let total = 0;
      for (let i = 0; i < a.length; i += 1) total += Math.abs(a[i] - b[i]);
      const meanDifference = total / a.length;
      console.log(
        `${key.padEnd(28)} mean difference ${meanDifference.toFixed(1)}`,
      );
      expect(meanDifference).toBeLessThan(16);
    },
  );
});
