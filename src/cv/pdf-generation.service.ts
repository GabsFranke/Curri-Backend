import { Injectable, InternalServerErrorException } from '@nestjs/common';
import * as puppeteer from 'puppeteer';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../logger/logger.service';
import {
  StyleGenerationService,
  IStyleVariables,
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
    styleVariables: IStyleVariables,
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
        const variablesCss =
          this.styleGenerationService.generateCssFromVariables(styleVariables);
        finalCssString = `${variablesCss}\n${baseCss}`;
      } catch (error) {
        const errorMessage =
          'Failed to generate CSS string from IStyleVariables.';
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
            ${finalCssString}
          </style>
        </head>
        <body>
          ${htmlContent}
        </body>
        </html>
      `;
      await page.setContent(fullHtml, { waitUntil: 'networkidle0' });

      this.logger.log('Generating PDF...');
      const puppeteerPdfBuffer = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: {
          top: '10mm',
          right: '15mm',
          bottom: '10mm',
          left: '15mm',
        },
      });

      this.logger.log('PDF generated successfully.');
      // Ensure it's a Node.js Buffer
      return Buffer.from(puppeteerPdfBuffer);
    } catch (error) {
      const errorMessage = 'Failed to generate PDF with Puppeteer';
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        // errorMessage could be error.message if more specific details are needed
        errorStack = error.stack;
      }
      this.logger.error(errorMessage, errorStack);
      throw new InternalServerErrorException('Could not generate PDF.');
    } finally {
      if (browser) {
        this.logger.log('Closing Puppeteer browser...');
        await browser.close();
      }
    }
  }
}
