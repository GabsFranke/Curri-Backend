import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  Logger,
  Inject,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { Prisma, CvMetadata, CvStatus } from '@prisma/client';
import { TemplatesService } from './templates.service';
import { PdfGenerationService } from './pdf-generation.service';
import {
  StorageService,
  STORAGE_SERVICE,
} from '../storage/storage.service.interface';
import {
  CreateCvRequestDto,
  CvMetadataDto,
  UpdateCvMetadataDto,
  CvMetadataListItemDto,
  PaginatedCvMetadataListDto,
} from './dto/cv.dto';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class CvService {
  private readonly logger = new Logger(CvService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly templatesService: TemplatesService,
    private readonly pdfGenerationService: PdfGenerationService,
    @Inject(STORAGE_SERVICE) private readonly storageService: StorageService,
    private readonly configService: ConfigService,
  ) {}

  // Method to generate a CV (HTML from template + data), then PDF, then upload
  async generateAndSaveCv(
    auth0UserId: string,
    createCvDto: CreateCvRequestDto,
  ): Promise<CvMetadata> {
    this.logger.log(
      `Starting CV generation for user ${auth0UserId}, template ${createCvDto.template_id}`,
    );

    try {
      // 1. Fetch template
      const template = await this.templatesService.getTemplateById(
        createCvDto.template_id,
      );
      if (!template) {
        // Should be handled by templatesService, but double check
        throw new NotFoundException(
          `Template with ID "${createCvDto.template_id}" not found.`,
        );
      }

      // 2. Inject cvDataJson into template's HTML (server-side templating)
      // For MVP, this might be a simple placeholder replacement or a more complex engine.
      // Assuming createCvDto.preview_content is the structured data to inject.
      // This step needs a robust HTML templating mechanism.
      // For now, let's assume a very basic placeholder replacement for {{PREVIEW_CONTENT}}
      // In a real scenario, you'd parse preview_content and map it to template placeholders.
      let processedHtml = template.html_structure;
      if (createCvDto.preview_content) {
        // This is a placeholder for actual templating logic.
        // e.g., using Handlebars: const templateFunc = Handlebars.compile(template.html_structure);
        // processedHtml = templateFunc(createCvDto.preview_content);
        // For now, a simple stringify for demonstration if preview_content is an object
        if (
          typeof createCvDto.preview_content === 'object' &&
          createCvDto.preview_content !== null
        ) {
          // A more sophisticated templating engine (e.g., Handlebars) would be used here.
          // This is a simplified placeholder.
          processedHtml = processedHtml.replace(
            '{{PREVIEW_CONTENT_JSON}}',
            JSON.stringify(createCvDto.preview_content, null, 2),
          );
        }
      }

      // 3. Call PdfGenerationService.generatePdf()
      this.logger.log(`Generating PDF for template ${template.id}`);
      const pdfBuffer = await this.pdfGenerationService.generatePdf(
        processedHtml,
        template.css_styles,
      );

      // 4. Call StorageService.upload()
      const cvFileName = `${auth0UserId}_${template.name.replace(/\s+/g, '_')}_${Date.now()}.pdf`;
      this.logger.log(`Uploading PDF: ${cvFileName}`);
      const uploadedFile = await this.storageService.upload(
        pdfBuffer,
        cvFileName,
        'application/pdf',
      );

      // 5. Create cv_metadata record
      this.logger.log(
        `Saving CV metadata to database. PDF Path: ${uploadedFile.path}`,
      );
      const cvMetadata = await this.prisma.cvMetadata.create({
        data: {
          auth0_user_id: auth0UserId,
          cv_name: createCvDto.cv_name || template.name, // Default to template name if not provided
          chat_session_id: createCvDto.chat_session_id,
          status: CvStatus.FINALIZED, // Assuming direct finalization after generation for now
          template_id: createCvDto.template_id,
          job_description_context: createCvDto.job_description_context,
          preview_content: createCvDto.preview_content || Prisma.JsonNull,
          pdf_storage_location_key: uploadedFile.path, // Store the path/key from storage service
          is_favorite: false, // Default
        },
      });
      this.logger.log(`CV metadata saved with ID: ${cvMetadata.id}`);
      return cvMetadata;
    } catch (error) {
      let errorMessage =
        'An unknown error occurred during CV generation and saving.';
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = error.message;
        errorStack = error.stack;
      }
      this.logger.error(
        `Failed during CV generation and saving for user ${auth0UserId}: ${errorMessage}`,
        errorStack,
      );
      // TODO: If CV metadata was partially created before an error, handle cleanup or set status to ERROR
      throw new InternalServerErrorException(
        'CV generation and saving failed.',
      );
    }
  }

  async getCvMetadataById(
    id: string,
    auth0UserId: string,
  ): Promise<CvMetadataDto> {
    // Changed return type
    const cvMetadata = await this.prisma.cvMetadata.findUnique({
      where: { id, auth0_user_id: auth0UserId },
    });
    if (!cvMetadata) {
      this.logger.warn(
        `CV metadata with ID "${id}" not found for user "${auth0UserId}".`,
      );
      throw new NotFoundException(
        `CV with ID "${id}" not found for this user.`,
      );
    }
    // Prisma's CvMetadata type should be structurally compatible with CvMetadataDto
    return cvMetadata as CvMetadataDto;
  }

  async listCvsForUser(
    auth0UserId: string,
    page: number = 1,
    limit: number = 10,
  ): Promise<PaginatedCvMetadataListDto> {
    const skip = (page - 1) * limit;
    const [items, total] = await this.prisma.$transaction([
      this.prisma.cvMetadata.findMany({
        where: { auth0_user_id: auth0UserId },
        select: {
          // Select fields for CvMetadataListItemDto
          id: true,
          cv_name: true,
          status: true,
          template_id: true,
          // pdf_storage_location_key: true, // Might be useful
          is_favorite: true,
          created_at: true,
          updated_at: true,
          // Omit large fields like job_description_context, preview_content, error_message
        },
        orderBy: { updated_at: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.cvMetadata.count({ where: { auth0_user_id: auth0UserId } }),
    ]);

    return {
      items: items as CvMetadataListItemDto[], // Cast needed due to select
      total,
      page,
      limit,
    };
  }

  async updateCvMetadata(
    id: string,
    auth0UserId: string,
    updateCvMetadataDto: UpdateCvMetadataDto,
  ): Promise<CvMetadataDto> {
    // First, ensure the CV belongs to the user and exists
    const existingCv = await this.prisma.cvMetadata.findUnique({
      where: { id, auth0_user_id: auth0UserId },
    });
    if (!existingCv) {
      throw new NotFoundException(
        `CV with ID "${id}" not found for this user.`,
      );
    }

    try {
      const updatedCv = await this.prisma.cvMetadata.update({
        where: { id }, // auth0UserId check already done
        data: {
          ...updateCvMetadataDto,
          // Ensure preview_content is handled correctly (it's Prisma.JsonValue | undefined)
          preview_content:
            updateCvMetadataDto.preview_content === undefined
              ? undefined
              : updateCvMetadataDto.preview_content || Prisma.JsonNull,
        },
      });
      this.logger.log(`CV metadata updated for ID: ${id}`);
      return updatedCv;
    } catch (error) {
      let errorMessage =
        'An unknown error occurred while updating CV metadata.';
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = error.message;
        errorStack = error.stack;
      }
      this.logger.error(
        `Failed to update CV metadata for ID "${id}": ${errorMessage}`,
        errorStack,
      );
      throw new InternalServerErrorException('Could not update CV metadata.');
    }
  }

  async deleteCv(id: string, auth0UserId: string): Promise<void> {
    const cvMetadata = await this.prisma.cvMetadata.findUnique({
      where: { id, auth0_user_id: auth0UserId },
    });

    if (!cvMetadata) {
      throw new NotFoundException(
        `CV with ID "${id}" not found for this user.`,
      );
    }

    try {
      // Delete from storage first
      if (cvMetadata.pdf_storage_location_key) {
        await this.storageService.delete(cvMetadata.pdf_storage_location_key);
        this.logger.log(
          `Deleted PDF from storage: ${cvMetadata.pdf_storage_location_key}`,
        );
      }
      // Then delete metadata record
      await this.prisma.cvMetadata.delete({
        where: { id },
      });
      this.logger.log(`CV metadata deleted for ID: ${id}`);
    } catch (error) {
      let errorMessage = 'An unknown error occurred while deleting CV.';
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = error.message;
        errorStack = error.stack;
      }
      this.logger.error(
        `Failed to delete CV with ID "${id}": ${errorMessage}`,
        errorStack,
      );
      // Consider if partial deletion occurred (e.g., file deleted but DB record not)
      throw new InternalServerErrorException('Could not delete CV.');
    }
  }

  async getCvDownloadUrl(id: string, auth0UserId: string): Promise<string> {
    const cvMetadata = await this.prisma.cvMetadata.findUnique({
      where: { id, auth0_user_id: auth0UserId },
    });

    if (!cvMetadata) {
      throw new NotFoundException(
        `CV with ID "${id}" not found for this user.`,
      );
    }
    if (!cvMetadata.pdf_storage_location_key) {
      throw new NotFoundException(`No PDF file associated with CV ID "${id}".`);
    }

    return this.storageService.getDownloadUrl(
      cvMetadata.pdf_storage_location_key,
    );
  }

  // Method to update only the preview_content of a CV (e.g., during agent interaction)
  async updateCvPreviewContent(
    id: string,
    auth0UserId: string,
    previewContent: Prisma.JsonValue,
  ): Promise<CvMetadataDto> {
    const existingCv = await this.prisma.cvMetadata.findUnique({
      where: { id, auth0_user_id: auth0UserId },
    });
    if (!existingCv) {
      throw new NotFoundException(
        `CV with ID "${id}" not found for this user.`,
      );
    }

    try {
      const updatedCv = await this.prisma.cvMetadata.update({
        where: { id },
        data: {
          preview_content: previewContent || Prisma.JsonNull,
          status: CvStatus.DRAFT, // Or PREVIEW_READY depending on flow
        },
      });
      this.logger.log(`CV preview content updated for ID: ${id}`);
      return updatedCv;
    } catch (error) {
      let errorMessage =
        'An unknown error occurred while updating CV preview content.';
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = error.message;
        errorStack = error.stack;
      }
      this.logger.error(
        `Failed to update CV preview content for ID "${id}": ${errorMessage}`,
        errorStack,
      );
      throw new InternalServerErrorException(
        'Could not update CV preview content.',
      );
    }
  }
}
