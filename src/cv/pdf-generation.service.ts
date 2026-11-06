import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { LoggerService } from '../logger/logger.service';
import type { StyleVariables } from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { extractPageMargins } from './style-utils';
import { BrowserPoolService } from './browser-pool.service';

@Injectable()
export class PdfGenerationService {
  constructor(
    private readonly logger: LoggerService,
    private readonly styleGenerationService: StyleGenerationService,
    private readonly browserPool: BrowserPoolService,
  ) {}

  async generatePdf(
    htmlContent: string,
    styleVariables: StyleVariables,
    baseCss: string,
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
          <title>CV</title>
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
        // then for the fonts and images still loading, as networkidle0 did.
        await page.setContent(fullHtml, { waitUntil: 'load' });
        await page.waitForNetworkIdle();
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
        const puppeteerPdfBuffer = await page.pdf({
          format: 'A4',
          printBackground: true,
          displayHeaderFooter: false,
          scale: 1,
          margin: pageMargins,
        });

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
      throw new InternalServerErrorException(
        `Could not generate PDF: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }
}
