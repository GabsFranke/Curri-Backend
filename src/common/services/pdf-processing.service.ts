import { Injectable } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';

// pdf-parse v2.4.5+ exports PDFParse as a class
// Using dynamic import to avoid TypeScript issues with CommonJS module
interface PDFParseResult {
  text: string;
  total: number;
}

interface PDFParseConstructor {
  new (options: { data: Buffer }): {
    getText(): Promise<PDFParseResult>;
  };
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PDFParse } = require('pdf-parse') as {
  PDFParse: PDFParseConstructor;
};

@Injectable()
export class PdfProcessingService {
  constructor(private readonly logger: LoggerService) {}

  async pdfToText(buffer: Buffer): Promise<string> {
    this.logger.log('Starting PDF to text conversion with pdf-parse.');

    if (!buffer || buffer.length === 0) {
      this.logger.error('Received empty or invalid buffer');
      throw new Error('Invalid PDF buffer: buffer is empty');
    }

    try {
      // pdf-parse v2.4.5+ requires instantiating the PDFParse class
      const parser = new PDFParse({ data: buffer });
      const result: PDFParseResult = await parser.getText();
      this.logger.log(
        `Finished PDF to text conversion. Extracted ${result.text.length} characters from ${result.total} pages.`,
      );
      return result.text;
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
}
