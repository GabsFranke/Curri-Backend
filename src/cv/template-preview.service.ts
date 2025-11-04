import { Injectable, InternalServerErrorException } from '@nestjs/common';
import * as puppeteer from 'puppeteer';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../logger/logger.service';
import {
  StyleGenerationService,
  StyleVariables,
} from './style-generation.service';
import { TemplatesService } from './templates.service';
import { HandlebarsService } from './handlebars.service';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';

// Re-export for backward compatibility
export { DEFAULT_PLACEHOLDER_DATA };

import { DetailedTemplateDto } from './dto/template.dto';

@Injectable()
export class TemplatePreviewService {
  private readonly logger = new LoggerService();

  constructor(
    private readonly configService: ConfigService,
    private readonly styleGenerationService: StyleGenerationService,
    private readonly templatesService: TemplatesService,
    private readonly handlebarsService: HandlebarsService,
  ) {
    this.logger.setPath('cv');
  }

  /**
   * Generates a preview image for a template
   * @param template The template to generate a preview for
   * @returns Base64 encoded PNG image
   */
  async generateTemplatePreview(
    template: DetailedTemplateDto,
  ): Promise<string> {
    let browser: puppeteer.Browser | null = null;
    try {
      // Create sample data for the preview
      const sampleData = DEFAULT_PLACEHOLDER_DATA;

      // Process the HTML template with sample data
      const processedHtml = this.handlebarsService.compile(
        template.html_template,
        sampleData,
      );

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
          '--single-process', // Important for Cloud Run
          '--disable-software-rasterizer',
          '--font-render-hinting=none', // Improve font rendering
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

      // Set viewport for consistent preview
      // Set viewport for A4 aspect ratio (210mm x 297mm = ~1:1.414)
      await page.setViewport({
        width: 794, // A4 width in pixels at 96 DPI
        height: 1123, // A4 height in pixels at 96 DPI
        deviceScaleFactor: 1,
      });

      this.logger.log('Generating CSS and setting page content...');
      let finalCssString = '';
      try {
        const variablesCss =
          this.styleGenerationService.generateCssFromVariables(
            template.style_variables as unknown as StyleVariables,
          );
        finalCssString = `${variablesCss}\n${template.base_css}`;
      } catch (error) {
        const errorMessage =
          'Failed to generate CSS string from StyleVariables.';
        this.logger.error(
          errorMessage,
          error instanceof Error ? error.stack : undefined,
        );
        finalCssString = template.base_css; // Fallback to just the base CSS
      }

      // Construct the full HTML document with embedded styles
      const fullHtml = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>Template Preview</title>
          <style>
            /* Preview rendering optimizations */
            * {
              -webkit-font-smoothing: antialiased;
              -moz-osx-font-smoothing: grayscale;
              text-rendering: optimizeLegibility;
            }
            
            ${finalCssString}
          </style>
        </head>
        <body>
          ${processedHtml}
        </body>
        </html>
      `;

      await page.setContent(fullHtml, { waitUntil: 'networkidle0' });

      // Wait a bit for all rendering to complete
      await new Promise((resolve) => setTimeout(resolve, 1000));

      this.logger.log('Generating preview screenshot...');
      // Capture screenshot
      const screenshotBuffer = await page.screenshot({
        type: 'png',
        fullPage: false,
        clip: {
          x: 0,
          y: 0,
          width: 794,
          height: 1123,
        },
      });

      this.logger.log('Preview generated successfully.');

      // Convert to base64 for returning
      return (screenshotBuffer as Buffer).toString('base64');
    } catch (error) {
      let errorMessage = 'Failed to generate template preview with Puppeteer';
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = `Failed to generate template preview: ${error.message}`;
        errorStack = error.stack;
      }
      this.logger.error(errorMessage, errorStack);
      throw new InternalServerErrorException(
        `Could not generate template preview: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    } finally {
      if (browser) {
        this.logger.log('Closing Puppeteer browser...');
        await browser.close();
      }
    }
  }

  /**
   * Generates a preview image for a template by ID
   * @param templateId The ID of the template to generate a preview for
   * @returns Base64 encoded PNG image
   */
  async generateTemplatePreviewById(templateId: string): Promise<string> {
    const template = await this.templatesService.getTemplateById(templateId);
    return this.generateTemplatePreview(template);
  }
}
