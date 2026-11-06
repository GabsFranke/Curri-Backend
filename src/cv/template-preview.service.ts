import { Injectable } from '@nestjs/common';
import { StyleGenerationService } from './style-generation.service';
import { TemplatesService } from './templates.service';
import { HandlebarsService } from './handlebars.service';
import { PdfGenerationService } from './pdf-generation.service';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';

// Re-export for backward compatibility
export { DEFAULT_PLACEHOLDER_DATA };

interface PdfParser {
  getScreenshot(params: {
    desiredWidth: number;
    imageBuffer: boolean;
    imageDataUrl: boolean;
  }): Promise<{ pages: { data: Uint8Array }[] }>;
  destroy(): Promise<void>;
}

// pdf-parse is CommonJS, loaded the same way as in pdf-processing.service.ts
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PDFParse } = require('pdf-parse') as {
  PDFParse: new (options: { data: Buffer }) => PdfParser;
};

/** A4 width at 96 dpi, the size the page PNGs are rendered at. */
const PAGE_WIDTH_PX = 794;

@Injectable()
export class TemplatePreviewService {
  constructor(
    private readonly styleGenerationService: StyleGenerationService,
    private readonly templatesService: TemplatesService,
    private readonly handlebarsService: HandlebarsService,
    private readonly pdfGenerationService: PdfGenerationService,
  ) {}

  /**
   * Renders the template with the sample CV (or `data`) through the same PDF path the CV
   * export uses, so margins and page breaks are the real ones.
   * @returns One PNG per PDF page, in page order
   */
  async generateTemplatePreviewById(
    templateId: string,
    data: object = DEFAULT_PLACEHOLDER_DATA,
  ): Promise<Uint8Array[]> {
    const composed = await this.templatesService.composeTemplate(templateId);
    if (
      !this.styleGenerationService.isValidStyleVariables(composed.variables)
    ) {
      throw new Error('the template style variables are not valid');
    }
    // The export passes the base CSS, without variables or A4 constraints
    const baseCss = await this.templatesService.getBaseCss(templateId);
    const html = this.handlebarsService.compile(composed.html, data);
    const pdf = await this.pdfGenerationService.generatePdf(
      html,
      composed.variables,
      baseCss,
    );

    const parser = new PDFParse({ data: pdf });
    try {
      const shots = await parser.getScreenshot({
        desiredWidth: PAGE_WIDTH_PX,
        imageBuffer: true,
        imageDataUrl: false,
      });
      return shots.pages.map((page) => page.data);
    } finally {
      await parser.destroy();
    }
  }
}
