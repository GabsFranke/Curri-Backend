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
export class ThumbnailGenerationService {
  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
    private readonly styleGenerationService: StyleGenerationService,
  ) {
    this.logger.setPath('cv');
  }

  async generateThumbnail(
    htmlContent: string,
    styleVariables: StyleVariables,
    baseCss: string,
    options?: {
      width?: number;
      height?: number;
    },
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
          '--single-process', // Important for Cloud Run
          '--disable-software-rasterizer',
          '--disable-extensions',
          '--disable-background-networking',
          '--disable-background-timer-throttling',
          '--disable-backgrounding-occluded-windows',
          '--disable-breakpad',
          '--disable-component-extensions-with-background-pages',
          '--disable-features=TranslateUI,VizDisplayCompositor',
          '--disable-ipc-flooding-protection',
          '--disable-renderer-backgrounding',
          '--force-color-profile=srgb',
          '--hide-scrollbars',
          '--metrics-recording-only',
          '--mute-audio',
          '--no-default-browser-check',
          '--no-pings',
          '--user-data-dir=/tmp/chrome-user-data',
          '--disk-cache-dir=/tmp/chrome-cache',
          '--disable-dbus', // Disable DBus to avoid connection errors in containers
        ],
        timeout: 90000, // Increase timeout to 90 seconds for Cloud Run
        dumpio: true, // Debug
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
      const fullHtml = this.buildFullHtml(htmlContent, finalCssString);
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
      const targetWidth = options?.width || 600;
      const targetHeight = options?.height || 848;
      const jpegBuffer = await this.resizeToThumbnail(
        screenshotBuffer,
        targetWidth,
        targetHeight,
      );

      this.logger.log(
        `Thumbnail generated successfully (${targetWidth}x${targetHeight}). Original: ${screenshotBuffer.length} bytes, Resized JPEG: ${jpegBuffer.length} bytes (${Math.round((1 - jpegBuffer.length / screenshotBuffer.length) * 100)}% reduction)`,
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

  private buildFullHtml(htmlContent: string, cssString: string): string {
    return `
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
          
          ${cssString}
        </style>
      </head>
      <body>
        ${htmlContent}
      </body>
      </html>
    `;
  }

  private async resizeToThumbnail(
    screenshotBuffer: Buffer | Uint8Array,
    width: number,
    height: number,
  ): Promise<Buffer> {
    // Resize from A4 (1588x2246 at 2x) to target thumbnail size
    // Less aggressive downscaling = better quality
    return sharp(screenshotBuffer)
      .resize(width, height, {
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
        quality: 100, // Higher quality for better text
        chromaSubsampling: '4:4:4', // No chroma subsampling for better text
        mozjpeg: true, // Use mozjpeg for better compression
        optimizeScans: true, // Progressive JPEG optimization
        trellisQuantisation: true, // Better quality at same file size
        overshootDeringing: true, // Reduce ringing artifacts
      })
      .toBuffer();
  }
}
