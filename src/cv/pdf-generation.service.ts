import { Injectable, InternalServerErrorException } from '@nestjs/common';
import * as puppeteer from 'puppeteer';
import sharp from 'sharp';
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

      // Set viewport to A4 size so content renders correctly
      // We'll resize to thumbnail size using Sharp afterwards
      await page.setViewport({
        width: 794, // A4 width in pixels at 96 DPI
        height: 1123, // A4 height in pixels at 96 DPI
        deviceScaleFactor: 2, // 2x for better quality before resize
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
            
            /* Force high-quality rendering for all elements */
            * {
              text-rendering: optimizeLegibility;
              -webkit-font-smoothing: antialiased;
              image-rendering: -webkit-optimize-contrast;
              image-rendering: crisp-edges;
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
        type: 'png', // PNG for lossless initial capture
        fullPage: false, // Capture only the viewport (first page)
        optimizeForSpeed: false, // Prioritize quality over speed
      });

      this.logger.log(
        'Resizing to thumbnail size with high-quality algorithm...',
      );
      // Resize from A4 (1588x2246 at 2x) to larger thumbnail (600x848)
      // Less aggressive downscaling = better quality
      // Display will be ~182x257, so 600x848 gives us 3.3x for excellent quality
      const jpegBuffer = await sharp(screenshotBuffer)
        .resize(600, 848, {
          kernel: 'lanczos3', // Highest quality resize algorithm
          fit: 'cover', // Maintain aspect ratio, crop if needed
          position: 'top', // Crop from top (show header of CV)
        })
        .sharpen({
          sigma: 0.8, // Moderate sharpening (less aggressive for larger output)
          m1: 1.0, // Sharpening threshold
          m2: 0.5, // Edge detection
        })
        .jpeg({
          quality: 95, // Higher quality for better text
          chromaSubsampling: '4:4:4', // No chroma subsampling for better text
          mozjpeg: true, // Use mozjpeg for better compression
          optimizeScans: true, // Progressive JPEG optimization
          trellisQuantisation: true, // Better quality at same file size
          overshootDeringing: true, // Reduce ringing artifacts
        })
        .toBuffer();

      this.logger.log(
        `Thumbnail generated successfully. Original: ${screenshotBuffer.length} bytes, Resized JPEG: ${jpegBuffer.length} bytes (${Math.round((1 - jpegBuffer.length / screenshotBuffer.length) * 100)}% reduction)`,
      );
      return jpegBuffer;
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
