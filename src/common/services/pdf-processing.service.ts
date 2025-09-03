import { Injectable } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';

// Type alias for the mupdf module to avoid importing it directly
type MupdfModule = typeof import('mupdf');

@Injectable()
export class PdfProcessingService {
  private mupdf: MupdfModule | null = null;

  constructor(private readonly logger: LoggerService) {
    this.logger.setPath('pdf-processing-service');
  }

  private async getMupdf(): Promise<MupdfModule> {
    if (!this.mupdf) {
      this.logger.log('Dynamically importing mupdf...');
      // Use dynamic import() to load the ESM mupdf module
      this.mupdf = await import('mupdf');
      this.logger.log('mupdf module loaded.');
    }
    return this.mupdf;
  }

  async pdfToText(buffer: Buffer): Promise<string> {
    this.logger.log('Starting PDF to text conversion.');
    const mupdf = await this.getMupdf();
    const doc = mupdf.Document.openDocument(buffer, 'application/pdf');
    let text = '';
    for (let i = 0; i < doc.countPages(); ++i) {
      const page = doc.loadPage(i);
      text += page.toStructuredText().asText();
    }
    this.logger.log('Finished PDF to text conversion.');
    return text;
  }

  async pdfToImage(buffer: Buffer): Promise<string> {
    this.logger.log('Starting PDF to image conversion.');
    const mupdf = await this.getMupdf();
    const doc = mupdf.Document.openDocument(buffer, 'application/pdf');
    // For now, we'll just process the first page.
    // In the future, we could extend this to handle multi-page documents.
    if (doc.countPages() === 0) {
      this.logger.warn('PDF has no pages, returning empty string.');
      return '';
    }
    const page = doc.loadPage(0);
    const pixmap = page.toPixmap(
      mupdf.Matrix.identity,
      mupdf.ColorSpace.DeviceRGB,
      false,
      true,
    );
    const pngImage = pixmap.asPNG();
    const base64Image = Buffer.from(pngImage).toString('base64');
    this.logger.log('Finished PDF to image conversion.');
    return base64Image;
  }
}
