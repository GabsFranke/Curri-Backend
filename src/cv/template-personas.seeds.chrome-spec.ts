import * as fs from 'fs';
import * as path from 'path';
import type { ConfigService } from '@nestjs/config';
import type { LoggerService } from '../logger/logger.service';
import type { PrismaService } from '../database/prisma.service';
import { BrowserPoolService } from './browser-pool.service';
import { HandlebarsService } from './handlebars.service';
import { PdfGenerationService } from './pdf-generation.service';
import { buildSampleCv } from './sample-cv/sample-cv';
import { SceneBakeService } from './scene-bake.service';
import { injectScenes } from './scene-inject.util';
import {
  parseStoredPersona,
  personOfStored,
} from './sample-cv/template-persona';
import { StyleGenerationService } from './style-generation.service';
import { TemplateCompositionService } from './template-composition.service';
import type { TemplateParts } from './template-check.service';

// pdf-parse is CommonJS, loaded the same way as in template-preview.service.ts
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PDFParse } = require('pdf-parse') as {
  PDFParse: new (options: { data: Buffer }) => {
    getInfo: () => Promise<{ total: number }>;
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

type SeedWithPersona = TemplateParts & {
  sample_persona?: unknown;
  scene_js?: string | null;
};

const loadSeed = (key: string): SeedWithPersona => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(path.join(templatesDir, key, 'index.ts')) as Record<
    string,
    SeedWithPersona | undefined
  >;
  const seed = Object.values(mod).find((v) => v && v.sections);
  if (!seed) throw new Error(`No template data exported by seed ${key}`);
  return seed;
};

const seeds = fs
  .readdirSync(templatesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .filter((name) => fs.existsSync(path.join(templatesDir, name, 'index.ts')))
  .map((key) => ({ key, seed: loadSeed(key) }))
  .filter(({ seed }) => seed.sample_persona != null);

/**
 * The gallery's large preview shows two pages of a template's sample CV, so a
 * seed's own persona, with the default sections, has to fill exactly two.
 */
describe('sample personas of the seeded templates', () => {
  let pool: BrowserPoolService;
  let pdfs: PdfGenerationService;
  let composition: TemplateCompositionService;
  let handlebars: HandlebarsService;
  let scenes: SceneBakeService;

  beforeAll(() => {
    pool = new BrowserPoolService(configService, logger);
    scenes = new SceneBakeService(configService);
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
    await scenes.onModuleDestroy();
  });

  it('finds the seeds that have a persona', () => {
    expect(seeds.length).toBeGreaterThanOrEqual(1);
  });

  it.each(seeds)('$key: its persona fills exactly two pages', async (entry) => {
    const { key, seed } = entry;
    const stored = parseStoredPersona(seed.sample_persona);
    if (!stored) throw new Error(`${key} has a sample_persona that is invalid`);
    const data = buildSampleCv(personOfStored(stored));

    // The same compile and PDF the previews use (template-preview.service.ts),
    // with a 3D seed's scene pictures put in first, as composeTemplate does
    let source = composition.composeFromParts(seed.layout_html, seed.sections);
    if (seed.scene_js) {
      source = injectScenes(
        source,
        await scenes.bake(seed.scene_js, seed.style_variables),
      );
    }
    const html = handlebars.compile(source, data);
    const baseCss = [
      seed.global_css ?? '',
      ...Object.values(seed.section_css ?? {}),
    ]
      .filter((layer) => layer.trim() !== '')
      .join('\n\n');
    const pdf = await pdfs.generatePdf(html, seed.style_variables, baseCss);

    const parser = new PDFParse({ data: pdf });
    let pages: number;
    try {
      pages = (await parser.getInfo()).total;
    } finally {
      await parser.destroy();
    }
    console.log(`${key.padEnd(28)} persona pages ${pages}`);
    expect(pages).toBe(2);
  });
});
