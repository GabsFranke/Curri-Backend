import { Injectable } from '@nestjs/common';
import { PdfProcessingService } from 'src/common/services/pdf-processing.service';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class ContentFactory {
  constructor(
    private readonly pdfProcessingService: PdfProcessingService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('content-factory');
  }

  async createContent(
    provider: string,
    agent: string,
    user_message: string,
    file?: Express.Multer.File,
    supportsMedia = true,
  ): Promise<
    Array<{
      type: string;
      text?: string;
      mimeType?: string;
      data?: string;
      image_url?: { url: string };
    }>
  > {
    this.logger.log(
      `Creating content for provider: ${provider}, agent: ${agent}, supportsMedia: ${supportsMedia}`,
    );
    const content: Array<{
      type: string;
      text?: string;
      mimeType?: string;
      data?: string;
      image_url?: { url: string };
    }> = [{ type: 'text', text: user_message }];

    if (!file) {
      this.logger.log('No file provided, returning text-only content.');
      return content;
    }

    this.logger.log(`Processing file of type: ${file.mimetype}`);

    // Special handling for profile-importer: always convert PDF to text
    if (agent === 'profile-importer' && file.mimetype === 'application/pdf') {
      this.logger.log(
        'Profile-importer agent with PDF: converting to text (works with all models)',
      );
      const text = await this.pdfProcessingService.pdfToText(file.buffer);
      this.logger.log(
        `Extracted ${text.length} characters from PDF. First 200 chars: ${text.substring(0, 200)}`,
      );
      content.push({ type: 'text', text: `PDF Content:\n${text}` });
      this.logger.log(
        `Final content array has ${content.length} items. Total text length: ${content.map((c) => c.text?.length || 0).reduce((a, b) => a + b, 0)}`,
      );
      return content;
    }

    // For models that don't support media, we can only handle text conversion
    if (!supportsMedia) {
      this.logger.warn(
        `Model does not support media. File will be ignored for agent ${agent}.`,
      );
      return content;
    }

    // Handle media-capable models
    if (provider === 'gemini') {
      this.logger.log('Using Gemini provider, attaching file as media.');
      content.push({
        type: 'media',
        mimeType: file.mimetype,
        data: file.buffer.toString('base64'),
      });
    } else if (
      provider === 'openai' ||
      provider === 'anthropic' ||
      provider === 'chutes'
    ) {
      this.logger.log(`Using ${provider} provider with media support.`);
      if (file.mimetype.startsWith('image/')) {
        this.logger.log('File is an image, creating image_url content.');
        content.push({
          type: 'image_url',
          image_url: {
            url: `data:${file.mimetype};base64,${file.buffer.toString(
              'base64',
            )}`,
          },
        });
      } else if (file.mimetype === 'application/pdf') {
        this.logger.log('File is a PDF, converting to image for vision model.');
        const base64Image = await this.pdfProcessingService.pdfToImage(
          file.buffer,
        );
        content.push({
          type: 'image_url',
          image_url: {
            url: `data:image/png;base64,${base64Image}`,
          },
        });
      } else {
        this.logger.warn(
          `Unsupported file type for ${provider}: ${file.mimetype}. File will be ignored.`,
        );
      }
    } else {
      this.logger.warn(
        `Provider ${provider} does not support media files. File will be ignored.`,
      );
    }

    this.logger.log('Finished creating content.');
    return content;
  }
}
