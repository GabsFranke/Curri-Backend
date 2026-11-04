import { Injectable, InternalServerErrorException } from '@nestjs/common';
import * as puppeteer from 'puppeteer';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../logger/logger.service';
import type { StyleVariables } from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { extractPageMargins } from './style-utils';
import { lockPage } from './lock-page.util';

@Injectable()
export class PdfGenerationService {
  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
    private readonly styleGenerationService: StyleGenerationService,
  ) {}

  async generatePdf(
    htmlContent: string,
    styleVariables: StyleVariables,
    baseCss: string,
  ): Promise<Buffer> {
    let browser: puppeteer.Browser | null = null;
    try {
      this.logger.log('Launching Puppeteer browser for PDF generation...');
      const launchOptions: puppeteer.LaunchOptions = {
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--disable-gpu',
        ],
        timeout: 60000, // Increase timeout to 60 seconds
      };

      const executablePath = this.configService.get<string>(
        'PUPPETEER_EXECUTABLE_PATH',
      );
      if (executablePath) {
        launchOptions.executablePath = executablePath;
        this.logger.log(`Using Puppeteer executable path: ${executablePath}`);
      } else {
        this.logger.warn('PUPPETEER_EXECUTABLE_PATH not set, using default');
      }

      this.logger.log(
        `Launching browser with options: ${JSON.stringify({ ...launchOptions, args: launchOptions.args })}`,
      );
      browser = await puppeteer.launch(launchOptions);
      const page = await browser.newPage();
      await lockPage(page);

      this.logger.log('Generating CSS and setting page content...');
      let finalCssString = '';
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
    } finally {
      if (browser) {
        this.logger.log('Closing Puppeteer browser...');
        await browser.close();
      }
    }
  }
}
