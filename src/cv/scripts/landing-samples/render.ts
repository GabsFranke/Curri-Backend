import * as fs from 'fs';
import * as path from 'path';
import * as puppeteer from 'puppeteer';
import sharp from 'sharp';
import type { LoadedSeed } from '../../../../prisma/seed_data/load-seed-folder';
import type { PrismaService } from '../../../database/prisma.service';
import { HandlebarsService } from '../../handlebars.service';
import { lockPage } from '../../lock-page.util';
import { extractPageMargins } from '../../style-utils';
import {
  StyleGenerationService,
  type StyleVariables,
} from '../../style-generation.service';
import { TemplateCompositionService } from '../../template-composition.service';
import {
  PHOTO_TOKEN,
  landingChatRows,
  landingFinalCv,
  landingFrames,
  landingPhoto,
} from './landing-samples.lib';
import { LANDING_SAMPLES } from './samples';

/**
 * Renders the home page's sample session ahead of time: for each sample
 * persona and each of its templates, the CV after every write (HTML), the
 * template's CSS and a thumbnail. The home page reads only these files and
 * never calls the backend. No database is touched.
 *
 * Usage:
 *   npm run landing:samples
 *   npm run landing:samples -- --out=<dir>
 */

const BACKEND_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const SEED_DIR = path.join(BACKEND_ROOT, 'prisma', 'seed_data', 'templates');
const DEFAULT_OUT = path.resolve(
  BACKEND_ROOT,
  '..',
  'frontend',
  'public',
  'landing-sample',
);
const THUMBNAIL_WIDTH = 600;

const log = {
  info: (m: string) => console.log(`[INFO] ${m}`),
  warn: (m: string) => console.warn(`[WARN] ${m}`),
};

/** The value of a --name=value argument, if given. */
const argValue = (name: string): string | undefined =>
  process.argv
    .slice(2)
    .find((a) => a.startsWith(`--${name}=`))
    ?.slice(name.length + 3);

/** Stable text for a file: fixed key order from how the objects are built, LF line ends. */
const toJson = (value: unknown): string =>
  `${JSON.stringify(value, null, 1)}\n`;

const handlebars = new HandlebarsService();
const styleGeneration = new StyleGenerationService();
// composeFromParts and composeCss do not use the database.
const composition = new TemplateCompositionService(
  null as unknown as PrismaService,
  handlebars,
  styleGeneration,
);

/**
 * A template seed as `npm run seed` stores it: the `<folder>Data` export of
 * its index.ts (spec-sheet gives spec_sheetData). That covers both kinds of
 * seed, plain-file folders and the older ones written in index.ts itself.
 */
function loadSeed(slug: string): LoadedSeed {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const seedModule = require(path.join(SEED_DIR, slug)) as Record<
    string,
    LoadedSeed | undefined
  >;
  const seed = seedModule[`${slug.replace(/[^a-zA-Z0-9_]/g, '_')}Data`];
  if (!seed) throw new Error(`Template "${slug}" has no seed export`);
  return seed;
}

/** Screenshots page 1 of a CV: an A4 page box with the template's own margins. */
async function renderPage(
  browser: puppeteer.Browser,
  html: string,
  css: string,
  styleVariables: StyleVariables,
): Promise<Buffer> {
  const margins = extractPageMargins(styleVariables);
  const fullHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    * {
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
      text-rendering: optimizeLegibility;
    }
    html, body { margin: 0 !important; padding: 0 !important; background: #fff; }
    /* Mirrors the PDF page box: A4 with the template's own page margins. */
    #page {
      width: 210mm;
      height: 297mm;
      padding: ${margins.top} ${margins.right} ${margins.bottom} ${margins.left};
      box-sizing: border-box;
      background: #fff;
      overflow: hidden;
    }
    ${css}
  </style>
</head>
<body><div id="page">${html}</div></body>
</html>`;

  const page = await browser.newPage();
  try {
    // No script and no network; fonts and photos are data URLs.
    await lockPage(page);
    await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 2 });
    await page.setContent(fullHtml, { waitUntil: 'load' });
    await page.waitForNetworkIdle();
    // Fonts and images that are still decoding.
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await new Promise((resolve) => setTimeout(resolve, 500));
    const element = await page.$('#page');
    if (!element) throw new Error('page box not found');
    return (await element.screenshot({ type: 'png' })) as Buffer;
  } finally {
    await page.close();
  }
}

async function render(): Promise<void> {
  const outDir = path.resolve(argValue('out') ?? DEFAULT_OUT);
  fs.mkdirSync(outDir, { recursive: true });
  log.info(`Writing to ${outDir}`);

  const browser = await puppeteer.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--font-render-hinting=none',
    ],
    timeout: 60000,
  });

  try {
    for (const sample of LANDING_SAMPLES) {
      const photo = landingPhoto(sample);
      const frameData = landingFrames(sample);
      const personaDir = path.join(outDir, sample.persona);
      // A dropped template must not stay behind.
      fs.rmSync(personaDir, { recursive: true, force: true });
      fs.mkdirSync(personaDir, { recursive: true });

      const templates: { slug: string; name: string }[] = [];
      for (const slug of sample.templates) {
        const seed = loadSeed(slug);
        if (seed.scene_js !== undefined) {
          throw new Error(
            `Template "${slug}" has a scene.js; the home page samples are 2D templates only`,
          );
        }
        const variables = seed.style_variables as unknown as StyleVariables;
        if (!styleGeneration.isValidStyleVariables(variables)) {
          throw new Error(`Template "${slug}" has no valid style variables`);
        }

        const composed = composition.composeFromParts(
          seed.layout_html,
          seed.sections,
        );
        const css = composition.composeCss(
          variables,
          seed.global_css,
          seed.section_css,
        );
        const validation = composition.validateComposition(
          composed,
          css,
          variables,
        );
        for (const message of [...validation.errors, ...validation.warnings]) {
          log.warn(`${sample.persona}/${slug}: ${message}`);
        }

        const rendered = frameData.map((data) =>
          handlebars.compile(composed, data),
        );
        const frames = rendered.map((html) =>
          html.split(photo).join(PHOTO_TOKEN),
        );
        const last = frames[frames.length - 1];
        if (!last.includes(PHOTO_TOKEN)) {
          log.warn(`${sample.persona}/${slug}: the last frame shows no photo`);
        }
        if (last.includes('data:image')) {
          log.warn(
            `${sample.persona}/${slug}: a data image other than the portrait is in the last frame`,
          );
        }

        fs.writeFileSync(
          path.join(personaDir, `${slug}.json`),
          toJson({
            slug,
            name: seed.name,
            styleVariables: seed.style_variables,
            css,
            frames,
          }),
        );

        const png = await renderPage(
          browser,
          rendered[rendered.length - 1],
          css,
          variables,
        );
        const webp = await sharp(png)
          .resize({ width: THUMBNAIL_WIDTH })
          .webp({ quality: 80 })
          .toBuffer();
        fs.writeFileSync(path.join(personaDir, `${slug}.webp`), webp);

        templates.push({ slug, name: seed.name });
        log.info(
          `${sample.persona}/${slug}: ${frames.length} frames, thumbnail ${(webp.length / 1024).toFixed(0)} KB`,
        );
      }

      fs.writeFileSync(
        path.join(outDir, `${sample.persona}.json`),
        toJson({
          persona: sample.persona,
          name: landingFinalCv(sample).about_me.full_name,
          photo,
          photoToken: PHOTO_TOKEN,
          templates,
          writes: landingChatRows(sample),
        }),
      );
    }
  } finally {
    await browser.close();
  }
  log.info('Done.');
}

render()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(
      error instanceof Error ? error.stack || error.message : String(error),
    );
    process.exit(1);
  });
