import * as fs from 'fs';
import * as path from 'path';
import type { ConfigService } from '@nestjs/config';
import type { LoggerService } from '../logger/logger.service';
import type { PrismaService } from '../database/prisma.service';
import { BrowserPoolService } from './browser-pool.service';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';
import { HandlebarsService } from './handlebars.service';
import { PdfGenerationService } from './pdf-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { TemplateCompositionService } from './template-composition.service';
import type { TemplateParts } from './template-check.service';

// pdf-parse is CommonJS, loaded the same way as in template-preview.service.ts
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PDFParse } = require('pdf-parse') as {
  PDFParse: new (options: { data: Buffer }) => {
    getText: () => Promise<{ text: string }>;
    getInfo: () => Promise<{ info?: { Title?: string } }>;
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

type Seed = TemplateParts & { styleIds?: string[] };

const loadSeed = (key: string): Seed | undefined => {
  const file = path.join(templatesDir, key, 'index.ts');
  if (!fs.existsSync(file)) return undefined;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(file) as Record<string, Seed | undefined>;
  return Object.values(mod).find((v) => v && v.sections);
};

/** The seeds the gallery shows as ATS-friendly. */
const atsSeeds = fs
  .readdirSync(templatesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .filter((key) => loadSeed(key)?.styleIds?.includes('ats'));

/**
 * A template called ATS-friendly gives a parser its words whole. Tracking wide
 * enough to read as a gap makes a PDF's text come out as "W O R K", which the
 * eye never sees: only the PDF's text shows it.
 */
describe('ATS-friendly seeds as a parser reads them', () => {
  let pool: BrowserPoolService;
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
    pdfs = new PdfGenerationService(logger, style, pool);
  });

  afterAll(async () => {
    await pool.onModuleDestroy();
  });

  const textOf = async (seed: Seed) => {
    const source = composition.composeFromParts(
      seed.layout_html,
      seed.sections,
    );
    const html = handlebars.compile(source, DEFAULT_PLACEHOLDER_DATA);
    const css = [
      seed.global_css ?? '',
      ...Object.values(seed.section_css ?? {}),
    ].join('\n');
    const pdf = await pdfs.generatePdf(html, seed.style_variables, css);
    const parser = new PDFParse({ data: pdf });
    try {
      return (await parser.getText()).text;
    } finally {
      await parser.destroy();
    }
  };

  it.each(atsSeeds)('%s: every word comes out whole', async (key) => {
    const text = await textOf(loadSeed(key) as Seed);

    // In any case: a design may set its section titles in capitals or not.
    expect(text).toMatch(/WORK\s+EXPERIENCE/i);
    expect(text).toMatch(/EDUCATION/i);
    expect(text).toMatch(/SKILLS/i);
    // Single letters in a row: "W O R K", or "I D" before the next word.
    expect(text.match(/(?<!\p{L})(?:\p{L} ){2,}/gu) ?? []).toEqual([]);
  });

  it("writes the name and title it is given into the PDF's Title property", async () => {
    const pdf = await pdfs.generatePdf(
      '<p>José Pérez</p>',
      {} as never,
      '',
      'José Pérez - Senior Backend Engineer & <Lead>',
    );
    const parser = new PDFParse({ data: pdf });
    try {
      expect((await parser.getInfo()).info?.Title).toBe(
        'José Pérez - Senior Backend Engineer & <Lead>',
      );
    } finally {
      await parser.destroy();
    }
  });
});
