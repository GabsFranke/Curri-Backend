import { NestFactory } from '@nestjs/core';
import * as fs from 'fs';
import * as path from 'path';
import * as puppeteer from 'puppeteer';
import { AppModule } from '../../app.module';
import { TemplatesService } from '../templates.service';
import { HandlebarsService } from '../handlebars.service';
import { PdfGenerationService } from '../pdf-generation.service';
import { StyleGenerationService } from '../style-generation.service';
import { DEFAULT_PLACEHOLDER_DATA } from '../constants/placeholder-data';
import { extractPageMargins } from '../style-utils';
import type { StyleVariables } from '../style-generation.service';

/**
 * Renders every seeded template to a PDF and a matching PNG.
 *
 * Both artifacts come from one source: the same composed template, the same
 * CSS, the same placeholder profile and the same page margins. That is the
 * point of the exercise, since preview and export sharing a single styling
 * source of truth is a stated requirement, and a matching pair is what makes
 * it checkable.
 *
 * The PNG is rendered here rather than through TemplatePreviewService. That
 * service produces template gallery thumbnails: it screenshots the document
 * body clipped to A4 pixel dimensions with no page margins applied, while the
 * PDF insets content by the template's margins. Pairing the two would show a
 * mismatch that is an artifact of comparing a thumbnail against a print, not
 * a real fidelity defect.
 *
 * The data is the built-in placeholder profile, which is entirely fictional,
 * so this needs no account, no login and no real user data.
 *
 * Usage:
 *   npm run generate:samples
 */

const log = {
  info: (m: string) => console.log(`[INFO] ${m}`),
  warn: (m: string) => console.warn(`[WARN] ${m}`),
  error: (m: string) => console.error(`[ERROR] ${m}`),
};

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * Screenshots one A4 page whose margin box matches what page.pdf() applies,
 * so the PNG depicts the same layout the PDF prints.
 */
async function renderPagePng(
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
    const page = await browser.newPage();
    await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 2 });
    // Puppeteer 25 dropped networkidle0 from setContent: wait for load,
    // then for the fonts and images still loading, as networkidle0 did.
    await page.setContent(fullHtml, { waitUntil: 'load' });
    await page.waitForNetworkIdle();
    await new Promise((resolve) => setTimeout(resolve, 500));

    const element = await page.$('#page');
    if (!element) throw new Error('page box not found');
    return (await element.screenshot({ type: 'png' })) as Buffer;
  } finally {
    await browser.close();
  }
}

async function generateSamples() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  const templatesService = app.get(TemplatesService);
  const handlebarsService = app.get(HandlebarsService);
  const pdfGenerationService = app.get(PdfGenerationService);
  const styleGenerationService = app.get(StyleGenerationService);

  const outDir = path.join(process.cwd(), 'samples');
  fs.mkdirSync(outDir, { recursive: true });

  let ok = 0;
  let failed = 0;

  try {
    const all = await templatesService.getAvailableTemplates();

    // --only=<substring> regenerates a single sample without redoing the set.
    const onlyArg = process.argv
      .slice(2)
      .find((a) => a.startsWith('--only='))
      ?.slice('--only='.length)
      .toLowerCase();

    const templates = onlyArg
      ? all.filter((t) => t.name.toLowerCase().includes(onlyArg))
      : all;

    log.info(
      `Found ${all.length} template(s)` +
        (onlyArg
          ? `, rendering ${templates.length} matching "${onlyArg}"`
          : ''),
    );

    for (const template of templates) {
      const slug = slugify(template.name);
      log.info(`Rendering "${template.name}"`);

      try {
        const composed = await templatesService.composeTemplate(template.id);

        // Same compile step the preview and the export both use.
        const processedHtml = handlebarsService.compile(
          composed.html,
          DEFAULT_PLACEHOLDER_DATA,
        );

        // composed.variables is what cv.service feeds the PDF service, so the
        // sample exercises the production path rather than a parallel one.
        const variables = composed.variables as unknown;
        const styleVariables = styleGenerationService.isValidStyleVariables(
          variables,
        )
          ? variables
          : undefined;

        if (!styleVariables) {
          log.warn(
            `  template "${template.name}" has no valid style variables; skipping`,
          );
          failed++;
          continue;
        }

        // Style generation injects a live Google Fonts @import, and the PDF
        // service waits for networkidle0, so a slow font fetch can stall an
        // export past its timeout. That is timing dependent, so retry once
        // before giving up on the template.
        let pdfBuffer: Buffer;
        try {
          pdfBuffer = await pdfGenerationService.generatePdf(
            processedHtml,
            styleVariables,
            composed.css,
          );
        } catch (first) {
          log.warn(
            `  first PDF attempt failed (${
              first instanceof Error ? first.message : String(first)
            }); retrying once`,
          );
          pdfBuffer = await pdfGenerationService.generatePdf(
            processedHtml,
            styleVariables,
            composed.css,
          );
        }
        const pdfPath = path.join(outDir, `${slug}.pdf`);
        fs.writeFileSync(pdfPath, pdfBuffer);

        const pngBuffer = await renderPagePng(
          processedHtml,
          composed.css,
          styleVariables,
        );
        const pngPath = path.join(outDir, `${slug}.png`);
        fs.writeFileSync(pngPath, pngBuffer);

        log.info(
          `  wrote ${slug}.pdf (${(pdfBuffer.length / 1024).toFixed(0)} KB) ` +
            `and ${slug}.png`,
        );
        ok++;
      } catch (error) {
        failed++;
        log.error(
          `  failed on "${template.name}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  } finally {
    await app.close();
  }

  log.info(`Done. ${ok} rendered, ${failed} failed. Output: ${outDir}`);
  return ok > 0;
}

// Booting the full application context opens handles that outlive app.close()
// (the database pool, the LangGraph checkpointer, debounce timers), so the
// process will not exit on its own. The other scripts in this directory exit
// explicitly for the same reason.
generateSamples()
  .then((succeeded) => {
    process.exit(succeeded ? 0 : 1);
  })
  .catch((error) => {
    log.error(
      error instanceof Error ? error.stack || error.message : String(error),
    );
    process.exit(1);
  });
