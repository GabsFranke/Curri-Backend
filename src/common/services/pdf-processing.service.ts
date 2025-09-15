import { Injectable } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';
import * as puppeteer from 'puppeteer';

@Injectable()
export class PdfProcessingService {
  constructor(private readonly logger: LoggerService) {
    this.logger.setPath('pdf-processing-service');
  }

  private async processPdf<T>(
    buffer: Buffer,
    callback: (page: puppeteer.Page) => Promise<T>,
  ): Promise<T> {
    let browser: puppeteer.Browser | null = null;
    try {
      browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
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
    this.logger.log('Starting PDF to text conversion with Puppeteer.');
    const text = await this.processPdf(buffer, async (page) => {
      // Extract text from the rendered PDF page
      return await page.evaluate(() => document.body.innerText);
    });
    this.logger.log('Finished PDF to text conversion with Puppeteer.');
    return text;
  }

  async pdfToImage(buffer: Buffer): Promise<string> {
    this.logger.log('Starting PDF to image conversion with Puppeteer.');
    const base64Image = await this.processPdf(buffer, async (page) => {
      // Take a screenshot of the first page
      // Take a screenshot of the first page and return it as a base64 string
      return await page.screenshot({
        encoding: 'base64',
        fullPage: true,
      });
    });
    this.logger.log('Finished PDF to image conversion with Puppeteer.');
    return base64Image;
  }
}
