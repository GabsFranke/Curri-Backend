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
      `Creating content for provider: ${provider}, agent: ${agent}`,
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

    if (provider === 'gemini') {
      this.logger.log('Using Gemini provider, attaching file as media.');
      content.push({
        type: 'media',
        mimeType: file.mimetype,
        data: file.buffer.toString('base64'),
      });
    } else if (provider === 'openai' || provider === 'chutes') {
      this.logger.log('Using OpenAI provider.');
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
        this.logger.log('File is a PDF, determining processing strategy.');
        // Define which agents require PDF-to-text conversion.
        // All other agents will receive the PDF as an image.
        const agentsRequiringText = ['profile-importer'];

        if (agentsRequiringText.includes(agent)) {
          this.logger.log(
            `Agent ${agent} requires text, converting PDF to text.`,
          );
          const text = await this.pdfProcessingService.pdfToText(file.buffer);
          content.push({ type: 'text', text: `PDF Content:\n${text}` });
        } else {
          this.logger.log(
            `Agent ${agent} requires image, converting PDF to image.`,
          );
          // Default behavior for all other agents is to treat the PDF as an image.
          const base64Image = await this.pdfProcessingService.pdfToImage(
            file.buffer,
          );
          content.push({
            type: 'image_url',
            image_url: {
              url: `data:image/png;base64,${base64Image}`,
            },
          });
        }
      } else {
        this.logger.warn(
          `Unsupported file type for OpenAI: ${file.mimetype}. File will be ignored.`,
        );
      }
      // Note: Other file types are currently ignored for OpenAI
    }

    this.logger.log('Finished creating content.');
    return content;
  }
}
