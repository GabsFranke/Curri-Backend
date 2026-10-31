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
    agent: string,
    user_message: string,
    files?: Express.Multer.File | Express.Multer.File[],
    supportsMedia = true,
  ): Promise<ContentPart[]> {
    this.logger.log(
      `Creating content for provider: ${provider}, agent: ${agent}, supportsMedia: ${supportsMedia}`,
    );
    const content: ContentPart[] = [{ type: 'text', text: user_message }];

    const fileList = Array.isArray(files) ? files : files ? [files] : [];

    if (fileList.length === 0) {
      this.logger.log('No file provided, returning text-only content.');
      return content;
    }

    for (const file of fileList) {
      await this.appendFile(content, file, provider, agent, supportsMedia);
    }

    this.logger.log('Finished creating content.');
    return content;
  }

  private async appendFile(
    content: ContentPart[],
    file: Express.Multer.File,
    provider: string,
    agent: string,
    supportsMedia: boolean,
  ): Promise<void> {
    this.logger.log(`Processing file of type: ${file.mimetype}`);

    // PDF handling strategy:
    // - LEGACY template-designer agent: Convert to image (for visual design analysis)
    // - All other agents (including supervisor/hierarchical): Convert to text (for content extraction)
    //
    // Note: The new hierarchical architecture uses template-composition-specialist which is
    // invoked as a tool by the application-coordinator. At this point, we only know the top-level
    // agent is "supervisor", so we default to text extraction. The specialist can access the
    // text content from the conversation context.
    if (file.mimetype === 'application/pdf') {
      // Only the LEGACY template-designer agent needs visual representation
      if (agent === 'template-designer' && supportsMedia) {
        this.logger.log(
          'LEGACY template-designer agent with PDF: converting to image for visual analysis',
        );
        const base64Image = await this.pdfProcessingService.pdfToImage(
          file.buffer,
        );
        content.push({
          type: 'image_url',
          image_url: {
            url: `data:image/png;base64,${base64Image}`,
          },
        });
        return;
      }

      // All other agents (supervisor, profile-importer, cv-writer, etc.) get text
      this.logger.log(
        `Agent ${agent} with PDF: converting to text (works with all models)`,
      );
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
      this.logger.warn(
        `Model does not support media. File will be ignored for agent ${agent}.`,
      );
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
