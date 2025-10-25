import { Injectable, InternalServerErrorException } from '@nestjs/common';
import * as puppeteer from 'puppeteer';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../logger/logger.service';
import {
  StyleGenerationService,
  StyleVariables,
} from './style-generation.service';

@Injectable()
export class PdfGenerationService {
  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
    private readonly styleGenerationService: StyleGenerationService,
  ) {
    this.logger.setPath('cv');
  }

  async generatePdf(
    htmlContent: string,
    styleVariables: StyleVariables,
    baseCss: string,
  ): Promise<Buffer> {
    let browser: puppeteer.Browser | null = null;
    try {
      this.logger.log('Launching Puppeteer browser...');
      const launchOptions: puppeteer.LaunchOptions = {
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--no-first-run',
          '--no-zygote',
          '--disable-gpu',
        ],
      };

      const executablePath = this.configService.get<string>(
        'PUPPETEER_EXECUTABLE_PATH',
      );
      if (executablePath) {
        launchOptions.executablePath = executablePath;
        this.logger.log(`Using Puppeteer executable path: ${executablePath}`);
      }

      browser = await puppeteer.launch(launchOptions);
      const page = await browser.newPage();

      this.logger.log('Generating CSS and setting page content...');
      let finalCssString = '';
      try {
        finalCssString = this.styleGenerationService.generateCompleteCSS(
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
            
            /* Improve font rendering consistency */
            body {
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
      await page.setContent(fullHtml, { waitUntil: 'networkidle0' });
      await page.emulateMediaType('screen');

      this.logger.log('Generating PDF...');
      const puppeteerPdfBuffer = await page.pdf({
        format: 'A4',
        printBackground: true,
        displayHeaderFooter: false,
        scale: 1,
      });

      this.logger.log('PDF generated successfully.');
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

  async generateThumbnail(
    htmlContent: string,
    styleVariables: StyleVariables,
    baseCss: string,
  ): Promise<Buffer> {
    let browser: puppeteer.Browser | null = null;
    try {
      this.logger.log('Launching Puppeteer browser for thumbnail...');
      const launchOptions: puppeteer.LaunchOptions = {
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--no-first-run',
          '--no-zygote',
          '--disable-gpu',
        ],
      };

      const executablePath = this.configService.get<string>(
        'PUPPETEER_EXECUTABLE_PATH',
      );
      if (executablePath) {
        launchOptions.executablePath = executablePath;
        this.logger.log(`Using Puppeteer executable path: ${executablePath}`);
      }

      browser = await puppeteer.launch(launchOptions);
      const page = await browser.newPage();

      // Set viewport for A4 aspect ratio (210mm x 297mm = ~1:1.414)
      // Using a reasonable resolution for thumbnails
      await page.setViewport({
        width: 794, // A4 width in pixels at 96 DPI
        height: 1123, // A4 height in pixels at 96 DPI
        deviceScaleFactor: 1,
      });

      this.logger.log('Generating CSS and setting page content...');
      let finalCssString = '';
      try {
        finalCssString = this.styleGenerationService.generateCompleteCSS(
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

      // Construct the full HTML document with embedded styles
      const fullHtml = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>CV Thumbnail</title>
          <style>
            /* Thumbnail rendering optimizations */
            * {
              -webkit-print-color-adjust: exact !important;
              color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            
            body {
              -webkit-font-smoothing: antialiased;
              -moz-osx-font-smoothing: grayscale;
              text-rendering: optimizeLegibility;
              margin: 0;
              padding: 0;
            }
            
            ${finalCssString}
          </style>
        </head>
        <body>
          ${htmlContent}
        </body>
        </html>
      `;
      await page.setContent(fullHtml, { waitUntil: 'networkidle0' });
      await page.emulateMediaType('screen');

      // Wait for the body tag to be present
      await page.waitForSelector('body');

      // Wait for all fonts to be loaded
      await page.evaluateHandle('document.fonts.ready');

      this.logger.log('Generating thumbnail screenshot...');
      const screenshotBuffer = await page.screenshot({
        type: 'jpeg',
        quality: 80,
        fullPage: false, // Capture only the viewport (first page)
      });

      this.logger.log('Thumbnail generated successfully.');
      return Buffer.from(screenshotBuffer);
    } catch (error) {
      let errorMessage = 'Failed to generate thumbnail with Puppeteer';
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = `Failed to generate thumbnail: ${error.message}`;
        errorStack = error.stack;
      }
      this.logger.error(errorMessage, errorStack);
      throw new InternalServerErrorException(
        `Could not generate thumbnail: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    } finally {
      if (browser) {
        this.logger.log('Closing Puppeteer browser...');
        await browser.close();
      }
    }
  }
}
