import { Injectable } from '@nestjs/common';
import { PdfProcessingService } from 'src/common/services/pdf-processing.service';
import { LoggerService } from 'src/logger/logger.service';

type ContentPart = {
  type: string;
  text?: string;
  mimeType?: string;
  data?: string;
  image_url?: { url: string };
};

@Injectable()
export class ContentFactory {
  constructor(
    private readonly pdfProcessingService: PdfProcessingService,
    private readonly logger: LoggerService,
  ) {}

  async createContent(
    provider: string,
    user_message: string,
    files?: Express.Multer.File | Express.Multer.File[],
    supportsMedia = true,
  ): Promise<ContentPart[]> {
    this.logger.log(
      `Creating content for provider: ${provider}, supportsMedia: ${supportsMedia}`,
    );
    const content: ContentPart[] = [{ type: 'text', text: user_message }];

    const fileList = Array.isArray(files) ? files : files ? [files] : [];

    if (fileList.length === 0) {
      this.logger.log('No file provided, returning text-only content.');
      return content;
    }

    for (const file of fileList) {
      await this.appendFile(content, file, provider, supportsMedia);
    }

    this.logger.log('Finished creating content.');
    return content;
  }

  private async appendFile(
    content: ContentPart[],
    file: Express.Multer.File,
    provider: string,
    supportsMedia: boolean,
  ): Promise<void> {
    this.logger.log(`Processing file of type: ${file.mimetype}`);

    if (file.mimetype === 'application/pdf') {
      // A PDF always goes in as text, which works with every model.
      this.logger.log('PDF: converting to text');
      const text = await this.pdfProcessingService.pdfToText(file.buffer);
      this.logger.log(
        `Extracted ${text.length} characters from PDF. First 200 chars: ${text.substring(0, 200)}`,
      );
      content.push({ type: 'text', text: `PDF Content:\n${text}` });
      this.logger.log(
        `Final content array has ${content.length} items. Total text length: ${content.map((c) => c.text?.length || 0).reduce((a, b) => a + b, 0)}`,
      );
      return;
    }

    // For non-PDF files, check media support
    if (!supportsMedia) {
      this.logger.warn('Model does not support media. File will be ignored.');
      return;
    }

    // Handle image files for media-capable models
    if (file.mimetype.startsWith('image/')) {
      if (provider === 'gemini') {
        this.logger.log('Using Gemini provider, attaching image as media.');
        content.push({
          type: 'media',
          mimeType: file.mimetype,
          data: file.buffer.toString('base64'),
        });
      } else if (
        provider === 'openai' ||
        provider === 'anthropic' ||
        provider === 'bedrock' ||
        provider === 'chutes'
      ) {
        this.logger.log(`Using ${provider} provider, attaching image.`);
        content.push({
          type: 'image_url',
          image_url: {
            url: `data:${file.mimetype};base64,${file.buffer.toString(
              'base64',
            )}`,
          },
        });
      } else {
        this.logger.warn(
          `Provider ${provider} does not support image files. File will be ignored.`,
        );
      }
    } else {
      this.logger.warn(
        `Unsupported file type for ${provider}: ${file.mimetype}. File will be ignored.`,
      );
    }
  }
}
