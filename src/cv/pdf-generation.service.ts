import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type { Page } from 'puppeteer';
import { LoggerService } from '../logger/logger.service';
import type { StyleVariables } from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { extractPageMargins } from './style-utils';
import { BrowserPoolService } from './browser-pool.service';
import { countPdfPages } from './pdf-page-count.util';
import type { PageMargins } from './style-utils';

/** A template opts in by setting this custom property to 1 on .cv-container. */
const FILL_LAST_PAGE_PROPERTY = '--cv-fill-last-page';

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

@Injectable()
export class PdfGenerationService {
  constructor(
    private readonly logger: LoggerService,
    private readonly styleGenerationService: StyleGenerationService,
    private readonly browserPool: BrowserPoolService,
  ) {}

  private async wantsFilledLastPage(page: Page): Promise<boolean> {
    return page.evaluate((property) => {
      const container = document.querySelector('.cv-container');
      if (!container) return false;
      return (
        getComputedStyle(container).getPropertyValue(property).trim() === '1'
      );
    }, FILL_LAST_PAGE_PROPERTY);
  }

  /**
   * Sets the container's min-height so its bottom edge lands 1 px above the
   * bottom of page number `pages`. The page is laid out at the print width
   * first, as the print will. False when the page box could not be measured.
   */
  private async fillLastPage(
    page: Page,
    pages: number,
    margins: PageMargins,
  ): Promise<boolean> {
    const box = await page.evaluate((m) => {
      const probe = document.createElement('div');
      probe.style.position = 'absolute';
      probe.style.visibility = 'hidden';
      probe.style.setProperty('width', `calc(210mm - ${m.left} - ${m.right})`);
      probe.style.setProperty('height', `calc(297mm - ${m.top} - ${m.bottom})`);
      document.body.appendChild(probe);
      const rect = probe.getBoundingClientRect();
      probe.remove();
      return { width: rect.width, height: rect.height };
    }, margins);
    if (!(box.width > 0) || !(box.height > 0)) return false;

    await page.setViewport({
      width: Math.round(box.width),
      height: Math.round(box.height),
    });
    return page.evaluate(
      (pageHeight, count) => {
        const container = document.querySelector<HTMLElement>('.cv-container');
        if (!container) return false;
        const top = container.getBoundingClientRect().top + window.scrollY;
        let height = count * pageHeight - top - 1;
        const style = getComputedStyle(container);
        if (style.boxSizing === 'content-box') {
          for (const side of [
            'paddingTop',
            'paddingBottom',
            'borderTopWidth',
            'borderBottomWidth',
          ] as const) {
            height -= parseFloat(style[side]) || 0;
          }
        }
        container.style.setProperty('min-height', `${height}px`, 'important');
        return true;
      },
      box.height,
      pages,
    );
  }

  /** `title` becomes the PDF's Title property, which some systems show or index. */
  async generatePdf(
    htmlContent: string,
    styleVariables: StyleVariables,
    baseCss: string,
    title = 'CV',
  ): Promise<Buffer> {
    try {
      return await this.browserPool.withPage(async (page) => {
        this.logger.log('Generating CSS and setting page content...');
        let finalCssString: string;
        try {
          finalCssString = this.styleGenerationService.generatePdfCSS(
            styleVariables,
            baseCss,
          );
        } catch (error) {
          const errorMessage =
            'Failed to generate CSS string from StyleVariables.';
          let errorStack: string | undefined = undefined;
          if (error instanceof Error) {
            errorStack = error.stack;
          }
          this.logger.error(errorMessage, errorStack);
          finalCssString = baseCss; // Fallback to just the base CSS
        }

        // Extract page margins from style variables for Puppeteer
        const pageMargins = extractPageMargins(styleVariables);

        this.logger.log(
          `[PDF] Page margins extracted: ${JSON.stringify(pageMargins)}`,
        );
        this.logger.log(
          `[PDF] HTML content length: ${htmlContent.length} characters`,
        );
        this.logger.log(`[PDF] Base CSS length: ${baseCss.length} characters`);
        this.logger.log(
          `[PDF] Final CSS length: ${finalCssString.length} characters`,
        );

        // Construct the full HTML document with embedded styles
        const fullHtml = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>${escapeHtml(title)}</title>
          <style>
            /* PDF rendering optimizations - preserve exact colors and backgrounds */
            * {
              -webkit-print-color-adjust: exact !important;
              color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            
            /* Reset body margins/padding - critical for PDF */
            body {
              margin: 0 !important;
              padding: 0 !important;
              -webkit-font-smoothing: antialiased;
              -moz-osx-font-smoothing: grayscale;
              text-rendering: optimizeLegibility;
            }
            
            ${finalCssString}
          </style>
        </head>
        <body>
          ${htmlContent}
        </body>
        </html>
      `;
        // Puppeteer 25 dropped networkidle0 from setContent: wait for load,
        // then for the fonts. The page is offline (see lockPage), so there is
        // no network to wait for: waitForNetworkIdle would always sit out its
        // fixed 500 ms. JavaScript is off too, so the limit is a Node timer.
        await page.setContent(fullHtml, { waitUntil: 'load' });
        let fontsTimer: NodeJS.Timeout | undefined;
        try {
          await Promise.race([
            page.evaluate(() => document.fonts.ready.then(() => undefined)),
            new Promise((resolve) => {
              fontsTimer = setTimeout(resolve, 2000);
            }),
          ]);
        } finally {
          clearTimeout(fontsTimer);
        }
        await page.emulateMediaType('screen');

        // Save HTML to file for debugging (development only)
        if (process.env.NODE_ENV === 'development') {
          const fs = await import('fs');
          const path = await import('path');
          const debugDir = path.join(process.cwd(), 'debug-pdf');
          if (!fs.existsSync(debugDir)) {
            fs.mkdirSync(debugDir, { recursive: true });
          }
          const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
          const debugFile = path.join(debugDir, `pdf-${timestamp}.html`);
          fs.writeFileSync(debugFile, fullHtml, 'utf-8');
          this.logger.log(`[PDF] Debug HTML saved to: ${debugFile}`);
        }

        this.logger.log(
          `Generating PDF with margins: ${JSON.stringify(pageMargins)}...`,
        );
        const print = () =>
          page.pdf({
            format: 'A4',
            printBackground: true,
            displayHeaderFooter: false,
            scale: 1,
            margin: pageMargins,
          });
        let puppeteerPdfBuffer = await print();

        // The editor stretches .cv-container over every sheet, so a decoration
        // at its bottom: 0 sits at the bottom of the last sheet. A template
        // that wants the same in the PDF opts in; print again with the
        // container stretched to the bottom of the last page.
        if (await this.wantsFilledLastPage(page)) {
          const pages = countPdfPages(Buffer.from(puppeteerPdfBuffer));
          if (
            pages > 0 &&
            (await this.fillLastPage(page, pages, pageMargins))
          ) {
            const filled = await print();
            const filledPages = countPdfPages(Buffer.from(filled));
            if (filledPages === pages) {
              puppeteerPdfBuffer = filled;
              this.logger.log(`[PDF] Filled the last page (${pages} pages).`);
            } else {
              this.logger.warn(
                `[PDF] Filling the last page changed the page count from ${pages} to ${filledPages}; using the unfilled PDF.`,
              );
            }
          }
        }

        this.logger.log('[PDF] PDF generated successfully.');
        this.logger.log(
          `[PDF] PDF buffer size: ${puppeteerPdfBuffer.length} bytes`,
        );

        // Ensure it's a Node.js Buffer
        return Buffer.from(puppeteerPdfBuffer);
      });
    } catch (error) {
      let errorMessage = 'Failed to generate PDF with Puppeteer';
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = `Failed to generate PDF: ${error.message}`;
        errorStack = error.stack;
      }
      this.logger.error(errorMessage, errorStack);
      // The browser's message stays in the log above, not in the response
      throw new InternalServerErrorException(
        'Could not generate the PDF. Try again.',
      );
    }
  }
}
