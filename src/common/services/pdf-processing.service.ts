import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from 'src/logger/logger.service';
import * as puppeteer from 'puppeteer';
import pdfParse from 'pdf-parse';

@Injectable()
export class PdfProcessingService {
  constructor(
    private readonly logger: LoggerService,
    private readonly configService: ConfigService,
  ) {
    this.logger.setPath('pdf-processing-service');
  }

  private async processPdfWithPuppeteer<T>(
    buffer: Buffer,
    callback: (page: puppeteer.Page) => Promise<T>,
  ): Promise<T> {
    let browser: puppeteer.Browser | null = null;
    try {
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
          '--disable-software-rasterizer',
          // Note: NOT using --single-process for PDF operations as it can cause stability issues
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

      // Load a blank page to execute script in
      await page.goto('about:blank');

      // Use page.evaluate to pass the buffer to the browser context and load it
      const pdfDataUrl = `data:application/pdf;base64,${buffer.toString(
        'base64',
      )}`;
      await page.goto(pdfDataUrl);

      return await callback(page);
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'An unknown error occurred';
      const errorStack = error instanceof Error ? error.stack : undefined;
      this.logger.error(
        `Error processing PDF with Puppeteer: ${errorMessage}`,
        errorStack,
      );
      throw error;
    } finally {
      if (browser) {
        await browser.close();
      }
    }
  }

  async pdfToText(buffer: Buffer): Promise<string> {
    this.logger.log('Starting PDF to text conversion with pdf-parse.');

    if (!buffer || buffer.length === 0) {
      this.logger.error('Received empty or invalid buffer');
      throw new Error('Invalid PDF buffer: buffer is empty');
    }

    try {
      const data = await pdfParse(buffer);
      this.logger.log(
        `Finished PDF to text conversion. Extracted ${data.text.length} characters from ${data.numpages} pages.`,
      );
      return data.text;
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'An unknown error occurred';
      const errorStack = error instanceof Error ? error.stack : undefined;
      this.logger.error(
        `Error parsing PDF with pdf-parse: ${errorMessage}`,
        errorStack,
      );
      throw error;
    }
  }

  async pdfToImage(buffer: Buffer): Promise<string> {
    this.logger.log('Starting PDF to image conversion with Puppeteer.');
    const base64Image = await this.processPdfWithPuppeteer(
      buffer,
      async (page) => {
        // Take a screenshot of the first page and return it as a base64 string
        return await page.screenshot({
          encoding: 'base64',
          fullPage: true,
        });
      },
    );
    this.logger.log('Finished PDF to image conversion with Puppeteer.');
    return base64Image;
  }
}
