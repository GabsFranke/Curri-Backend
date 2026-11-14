import { Injectable } from '@nestjs/common';
import sharp from 'sharp';
import { StyleGenerationService } from './style-generation.service';
import { TemplatesService } from './templates.service';
import { HandlebarsService } from './handlebars.service';
import { PdfGenerationService } from './pdf-generation.service';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';
import {
  TEMPLATE_PAGE_IMAGE_COUNT,
  TEMPLATE_PAGE_IMAGE_WIDTH,
  TEMPLATE_PAGE_WEBP_QUALITY,
} from './template-thumbnail.store';

// Re-export for backward compatibility
export { DEFAULT_PLACEHOLDER_DATA };

interface PdfParser {
  getScreenshot(params: {
    desiredWidth: number;
    imageBuffer: boolean;
    imageDataUrl: boolean;
    partial?: number[];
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
    data: Record<string, unknown> = DEFAULT_PLACEHOLDER_DATA,
  ): Promise<Uint8Array[]> {
    return this.renderPages(templateId, data, PAGE_WIDTH_PX);
  }

  /**
   * Makes the large preview's page images: the first two pages of the
   * template's sample CV (its persona, with their portrait and the default
   * sections) as WebP files 1200 wide, through the same PDF path as above.
   * The files and their keys are stored by
   * {@link TemplatesService.storePageImages}, which also deletes the
   * previous ones. With a non-English site `locale` the sample is in that
   * language and the images are kept for it (`localized_previews`).
   */
  async generateAndStorePageImages(
    templateId: string,
    locale?: string,
  ): Promise<void> {
    const before = await this.templatesService.readPageImageKeys(
      templateId,
      locale,
    );
    const pages = await this.renderPages(
      templateId,
      await this.templatesService.sampleCv(templateId, { locale }),
      TEMPLATE_PAGE_IMAGE_WIDTH,
      Array.from({ length: TEMPLATE_PAGE_IMAGE_COUNT }, (_, i) => i + 1),
    );
    const images = await Promise.all(
      pages
        .slice(0, TEMPLATE_PAGE_IMAGE_COUNT)
        .map((png) =>
          sharp(png)
            .webp({ quality: TEMPLATE_PAGE_WEBP_QUALITY, effort: 5 })
            .toBuffer(),
        ),
    );
    await this.templatesService.storePageImages(
      templateId,
      images,
      before,
      locale,
    );
  }

  private async renderPages(
    templateId: string,
    data: Record<string, unknown>,
    desiredWidth: number,
    partial?: number[],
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
        desiredWidth,
        imageBuffer: true,
        imageDataUrl: false,
        ...(partial ? { partial } : {}),
      });
      return shots.pages.map((page) => page.data);
    } finally {
      await parser.destroy();
    }
  }
}
