import { randomBytes } from 'crypto';
import sharp from 'sharp';
import type { ConfigService } from '@nestjs/config';
import type { LoggerService } from '../logger/logger.service';
import type { PrismaService } from '../database/prisma.service';
import { BrowserPoolService } from './browser-pool.service';
import { HandlebarsService } from './handlebars.service';
import { PdfGenerationService } from './pdf-generation.service';
import { StyleGenerationService } from './style-generation.service';
import type { StyleVariables } from './style-generation.service';
import { TemplateCompositionService } from './template-composition.service';
import { TemplateCheckService } from './template-check.service';
import type { TemplateParts } from './template-check.service';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';
import {
  DEFAULT_PHOTO_FOCUS,
  cropPhoto,
  normalizePhoto,
  withPhoto,
} from './user-photo.service';
import * as creative from './__fixtures__/creative-template';
import { the_executiveData } from '../../prisma/seed_data/templates/the-executive';

/**
 * Real Chrome. The photo spot is whatever <img src="{{about_me.photo}}"> the
 * author writes: any shape of it passes the check with no change to the app,
 * and the ways of losing it are each caught. A real JPEG then goes through
 * the render and PDF path the export uses, with the network off.
 */

const configService = {
  get: (key: string) => process.env[key],
} as unknown as ConfigService;
const logger = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as LoggerService;

const IMG = '<img class="p" src="{{about_me.photo}}" alt="">';
const HEXAGON =
  '.p{width:120px;height:150px;object-fit:cover;clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%)}';
const CIRCLE =
  '.p{width:120px;height:120px;object-fit:cover;border-radius:50%}';
const SQUARE = '.p{width:120px;height:120px;object-fit:cover}';
const TALL = '.p{width:80px;height:160px;object-fit:cover}';

describe('the CV photo with real Chrome', () => {
  let pool: BrowserPoolService;
  let handlebars: HandlebarsService;
  let composition: TemplateCompositionService;
  let checker: TemplateCheckService;
  let pdfService: PdfGenerationService;

  const base: TemplateParts = {
    layout_html: creative.layout_html,
    sections: creative.sections,
    global_css: creative.global_css,
    section_css: {},
    style_variables: the_executiveData.style_variables as StyleVariables,
  };

  /** The creative design with its own photo line replaced by `markup` and `css`. */
  const design = (markup: string, css = SQUARE): TemplateParts => {
    const layout_html = base.layout_html.replace(
      /\{\{#if about_me\.photo\}\}<img class="portrait"[^\n]*\{\{\/if\}\}/,
      markup,
    );
    expect(layout_html).not.toBe(base.layout_html);
    return { ...base, layout_html, global_css: `${base.global_css}\n${css}` };
  };

  beforeAll(async () => {
    pool = new BrowserPoolService(configService, logger);
    handlebars = new HandlebarsService();
    const style = new StyleGenerationService();
    composition = new TemplateCompositionService(
      null as unknown as PrismaService,
      handlebars,
      style,
    );
    checker = new TemplateCheckService(
      null as unknown as PrismaService,
      pool,
      composition,
      handlebars,
      style,
    );
    pdfService = new PdfGenerationService(logger, style, pool);
    await checker.checkParts(base);
  });

  afterAll(async () => {
    await pool.onModuleDestroy();
  });

  describe('the check', () => {
    it.each([
      ['a hexagon (clip-path)', HEXAGON],
      ['a circle (border-radius)', CIRCLE],
      ['a square', SQUARE],
    ])('passes %s with photo ok', async (_name, css) => {
      const report = await checker.checkParts(design(IMG, css));

      expect(report.photo).toBe('ok');
      expect(report.missing).toEqual([]);
      expect(report.passed).toBe(true);
    });

    it('passes the creative design as it is, with photo ok', async () => {
      const report = await checker.checkParts(base);

      expect(report.photo).toBe('ok');
      expect(report.passed).toBe(true);
    });

    it.each([
      [
        'the @root form',
        '<img class="p" src="{{@root.about_me.photo}}" alt="">',
      ],
      ['an unquoted src', '<img class="p" src={{about_me.photo}} alt="">'],
    ])('passes %s with photo ok', async (_name, markup) => {
      const report = await checker.checkParts(design(markup));

      expect(report.photo).toBe('ok');
      expect(report.missing).toEqual([]);
      expect(report.passed).toBe(true);
    });

    it('passes @root.summary as an editable field', async () => {
      const parts = design(IMG);
      parts.layout_html = parts.layout_html.replace(
        '{{summary}}',
        '{{@root.summary}}',
      );

      const report = await checker.checkParts(parts);

      expect(report.fields.find((f) => f.path === 'summary')?.status).toBe(
        'ok',
      );
      expect(report.passed).toBe(true);
    });

    it('says none, and passes, for a design without a photo', async () => {
      const report = await checker.checkParts(design(''));

      expect(report.photo).toBe('none');
      expect(report.passed).toBe(true);
    });

    it('catches a photo inside display:none as hidden', async () => {
      const report = await checker.checkParts(
        design(`<div style="display:none">${IMG}</div>`),
      );

      expect(report.photo).toBe('hidden');
      expect(report.passed).toBe(false);
      expect(report.missing.join('\n')).toContain('about_me.photo');
    });

    it('catches a photo of zero size as hidden', async () => {
      const report = await checker.checkParts(
        design(IMG, '.p{width:0;height:0}'),
      );

      expect(report.photo).toBe('hidden');
    });

    it('catches an overlay that would take the click as covered', async () => {
      const report = await checker.checkParts(
        design(
          `<div class="frame">${IMG}<div class="veil"></div></div>`,
          `${SQUARE}.frame{position:relative;width:120px;height:120px}.veil{position:absolute;inset:0}`,
        ),
      );

      expect(report.photo).toBe('covered');
      expect(report.passed).toBe(false);
    });

    it('accepts an overlay with pointer-events:none', async () => {
      const report = await checker.checkParts(
        design(
          `<div class="frame">${IMG}<div class="veil"></div></div>`,
          `${SQUARE}.frame{position:relative;width:120px;height:120px}.veil{position:absolute;inset:0;pointer-events:none}`,
        ),
      );

      expect(report.photo).toBe('ok');
      expect(report.passed).toBe(true);
    });

    it('catches the field printed as text as as_text', async () => {
      const report = await checker.checkParts(
        design('<p>{{about_me.photo}}</p>'),
      );

      expect(report.photo).toBe('as_text');
      expect(report.passed).toBe(false);
    });

    it('catches an img that is wired to another path as not_editable', async () => {
      const report = await checker.checkParts(
        design(
          '<img class="p" src="{{about_me.photo}}" data-editable-image data-path="summary" alt="">',
        ),
      );

      expect(report.photo).toBe('not_editable');
      expect(report.passed).toBe(false);
    });
  });

  describe('a real photo through the render and the PDF', () => {
    const GREEN = { r: 0, g: 200, b: 0 };
    let uri: string;
    let noisyUri: string;

    beforeAll(async () => {
      const green = await sharp({
        create: { width: 1200, height: 1500, channels: 3, background: GREEN },
      })
        .png()
        .toBuffer();
      const storedGreen = await normalizePhoto(green);
      uri = `data:image/jpeg;base64,${(await cropPhoto(storedGreen, DEFAULT_PHOTO_FOCUS)).toString('base64')}`;

      // Pure noise does not compress: the worst photo the pipeline can make
      const raw = randomBytes(3000 * 2000 * 3);
      const storedNoisy = await normalizePhoto(
        await sharp(raw, { raw: { width: 3000, height: 2000, channels: 3 } })
          .jpeg({ quality: 95 })
          .toBuffer(),
      );
      // The whole image: the largest crop there is
      const noisy = await cropPhoto(storedNoisy, { x: 0.5, y: 0.5, zoom: 1 });
      console.log(
        `photo for the size test: ${Math.round(noisy.length / 1024)} KB`,
      );
      noisyUri = `data:image/jpeg;base64,${noisy.toString('base64')}`;
    });

    const render = (parts: TemplateParts, photo: string | null) => {
      const source = composition.composeFromParts(
        parts.layout_html,
        parts.sections,
      );
      return handlebars.compile(
        source,
        withPhoto(DEFAULT_PLACEHOLDER_DATA, photo),
      );
    };

    it('keeps the editing attributes on the img after sanitizing', () => {
      const html = render(design(IMG, HEXAGON), uri);

      expect(html).toMatch(
        /<img[^>]*data-editable-image[^>]*data-path="about_me\.photo"/,
      );
      expect(html).toContain(`src="${uri}"`);
    });

    it('puts the image in the PDF with the network blocked', async () => {
      const parts = design(IMG, HEXAGON);
      const html = render(parts, uri);
      const pdf = await pdfService.generatePdf(
        html,
        parts.style_variables,
        parts.global_css,
      );

      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { PDFParse } = require('pdf-parse') as {
        PDFParse: new (options: { data: Buffer }) => {
          getImage(params?: object): Promise<{
            pages: { images: { width: number; height: number }[] }[];
          }>;
          getScreenshot(params: object): Promise<{
            pages: { data: Uint8Array }[];
          }>;
          destroy(): Promise<void>;
        };
      };
      const parser = new PDFParse({ data: pdf });
      try {
        const images = (await parser.getImage()).pages.flatMap(
          (page) => page.images,
        );
        // 1200x1500 cropped by the default focus is 800x760; the hexagon's
        // 4:5 box shows 608x760 of it, the rest is cut by object-fit: cover
        expect(images.some((i) => i.width === 608 && i.height === 760)).toBe(
          true,
        );

        const shot = await parser.getScreenshot({
          desiredWidth: 794,
          imageBuffer: true,
          imageDataUrl: false,
        });
        const { data } = await sharp(Buffer.from(shot.pages[0].data))
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        let green = 0;
        for (let i = 0; i < data.length; i += 3) {
          if (data[i] < 60 && data[i + 1] > 150 && data[i + 2] < 60) green++;
        }
        // The hexagon is 120x150 CSS px: thousands of green pixels
        expect(green).toBeGreaterThan(5000);
      } finally {
        await parser.destroy();
      }
    });

    it('measures the size and time of a render with a photo', () => {
      const sizes = [
        ['hexagon', design(IMG, HEXAGON)],
        ['circle', design(IMG, CIRCLE)],
        ['square', design(IMG, SQUARE)],
        ['creative', base],
      ] as const;
      const rows = sizes.map(([name, parts]) => {
        const html = render(parts, noisyUri);
        return { name, kb: Math.round(Buffer.byteLength(html) / 1024) };
      });
      const largest = Math.max(...rows.map((r) => r.kb));

      const parts = design(IMG, HEXAGON);
      const source = composition.composeFromParts(
        parts.layout_html,
        parts.sections,
      );
      const time = (photo: string | null) => {
        const data = withPhoto(DEFAULT_PLACEHOLDER_DATA, photo);
        handlebars.compile(source, data);
        const start = performance.now();
        for (let i = 0; i < 30; i++) handlebars.compile(source, data);
        return (performance.now() - start) / 30;
      };
      const withMs = time(noisyUri);
      const withoutMs = time(null);
      console.log(
        `rendered HTML with the photo: ${rows.map((r) => `${r.name} ${r.kb} KB`).join(', ')}; compile ${withMs.toFixed(2)} ms with, ${withoutMs.toFixed(2)} ms without (placeholder)`,
      );

      expect(largest).toBeLessThan(300);
    });
  });

  describe('a photo framed by its focus', () => {
    let framed: string;

    beforeAll(async () => {
      // Red on the top half, blue below; the focus sits in the red
      const stored = await normalizePhoto(
        await sharp({
          create: {
            width: 1200,
            height: 1500,
            channels: 3,
            background: '#0000ff',
          },
        })
          .composite([
            {
              input: await sharp({
                create: {
                  width: 1200,
                  height: 750,
                  channels: 3,
                  background: '#ff0000',
                },
              })
                .png()
                .toBuffer(),
              left: 0,
              top: 0,
            },
          ])
          .png()
          .toBuffer(),
      );
      framed = `data:image/jpeg;base64,${(await cropPhoto(stored, { x: 0.5, y: 0.2, zoom: 2 })).toString('base64')}`;
    });

    // The crop is 600x300; each box keeps its centre at its own proportions
    it.each([
      ['a circle', CIRCLE, 300],
      ['a tall rectangle', TALL, 150],
      ['a hexagon', HEXAGON, 240],
    ])(
      'keeps photo ok and prints the crop in %s',
      async (_name, css, shownWidth) => {
        const parts = design(IMG, css);
        expect((await checker.checkParts(parts)).photo).toBe('ok');

        const html = composition.composeFromParts(
          parts.layout_html,
          parts.sections,
        );
        const pdf = await pdfService.generatePdf(
          handlebars.compile(html, withPhoto(DEFAULT_PLACEHOLDER_DATA, framed)),
          parts.style_variables,
          parts.global_css,
        );

        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { PDFParse } = require('pdf-parse') as {
          PDFParse: new (options: { data: Buffer }) => {
            getImage(params?: object): Promise<{
              pages: { images: { width: number; height: number }[] }[];
            }>;
            getScreenshot(params: object): Promise<{
              pages: { data: Uint8Array }[];
            }>;
            destroy(): Promise<void>;
          };
        };
        const parser = new PDFParse({ data: pdf });
        try {
          const images = (await parser.getImage()).pages.flatMap(
            (page) => page.images,
          );
          expect(
            images.some((i) => i.width === shownWidth && i.height === 300),
          ).toBe(true);

          const shot = await parser.getScreenshot({
            desiredWidth: 794,
            imageBuffer: true,
            imageDataUrl: false,
          });
          const { data } = await sharp(Buffer.from(shot.pages[0].data))
            .removeAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true });
          let red = 0;
          for (let i = 0; i < data.length; i += 3) {
            if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60) red++;
          }
          expect(red).toBeGreaterThan(3000);
        } finally {
          await parser.destroy();
        }
      },
    );
  });
});
