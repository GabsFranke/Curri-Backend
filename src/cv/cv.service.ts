import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  Inject,
  HttpException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { Result, success, failure } from '../common/types/result.type';
import { CvMetadata, Prisma, CvStatus } from '@prisma/client';
import * as Handlebars from 'handlebars';
import {
  STORAGE_SERVICE,
  StorageService,
} from '../storage/storage.service.interface';
import { PdfGenerationService } from './pdf-generation.service';
import { TemplatesService } from './templates.service';
import {
  PaginatedCvMetadataListDto,
  UpdateCvMetadataDto,
  CvWithTemplateDto,
} from './dto/cv.dto';
import { CvPreviewContentType } from '../agent/schemas/cv-preview-content.schema';
import { merge, mergeWith } from 'lodash';
import { DeepPartial } from 'src/common/types/deep-partial.type';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class CvService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_SERVICE)
    private readonly storageService: StorageService,
    private readonly pdfGenerationService: PdfGenerationService,
    private readonly templatesService: TemplatesService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('cv');
    this.registerHandlebarsHelpers();
  }

  private registerHandlebarsHelpers() {
    Handlebars.registerHelper('formatDate', (dateString, endDateString) => {
      // Changed to arrow function
      if (typeof dateString !== 'string' || !dateString) return '';
      let output = '';
      try {
        // Ensure dateString is a string before calling string methods
        const parseableStartDate = dateString.match(/^\d{4}-\d{2}-\d{2}$/)
          ? dateString // Handle YYYY-MM-DD format
          : dateString.match(/^\d{4}$/)
            ? `${dateString}-01-02`
            : dateString.includes(' ')
              ? dateString
              : dateString + '-02';

        const startDateInput =
          typeof parseableStartDate === 'string' ||
          typeof parseableStartDate === 'number'
            ? parseableStartDate
            : String(parseableStartDate);
        const startDateObj = new Date(startDateInput);
        output = startDateObj.toLocaleDateString('en-US', {
          month: 'long',
          year: 'numeric',
        });
        if (dateString.match(/^\d{4}$/)) {
          output = startDateObj.toLocaleDateString('en-US', {
            year: 'numeric',
          });
        }

        if (
          typeof endDateString === 'string' &&
          endDateString.toLowerCase() !== 'present' &&
          endDateString !== ''
        ) {
          const parseableEndDate = endDateString.match(/^\d{4}-\d{2}-\d{2}$/)
            ? endDateString // Handle YYYY-MM-DD format
            : endDateString.match(/^\d{4}$/)
              ? `${endDateString}-01-02`
              : endDateString.includes(' ')
                ? endDateString
                : endDateString + '-02';
          const endDateObj = new Date(parseableEndDate);
          let formattedEndDate = endDateObj.toLocaleDateString('en-US', {
            month: 'long',
            year: 'numeric',
          });
          if (endDateString.match(/^\d{4}$/)) {
            formattedEndDate = endDateObj.toLocaleDateString('en-US', {
              year: 'numeric',
            });
          }
          output += ' – ' + formattedEndDate;
        } else if (
          typeof endDateString === 'string' &&
          endDateString.toLowerCase() === 'present'
        ) {
          output += ' – Present';
        }
      } catch (e: unknown) {
        this.logger.warn(
          // 'this' now refers to CvService instance
          `Handlebars 'formatDate' helper caught an error: ${e instanceof Error ? e.message : String(e)}`,
        );
        output = dateString;
        if (typeof endDateString === 'string' && endDateString !== '') {
          output += ' – ' + endDateString;
        }
      }
      return output;
    });

    Handlebars.registerHelper('eq', (a, b) => {
      // Changed to arrow function
      return a === b;
    });
    Handlebars.registerHelper('toLowerCase', (str) => {
      // Changed to arrow function
      return typeof str === 'string' ? str.toLowerCase() : '';
    });
    Handlebars.registerHelper('joinArray', (array, separator) => {
      // Changed to arrow function
      if (!Array.isArray(array)) return '';
      return array.join(typeof separator === 'string' ? separator : ', ');
    });
    this.logger.log('Handlebars helpers registered.');
  }

  compileHtmlWithData(
    templateHtml: string,
    cvData: Record<string, unknown>,
  ): Result<string, InternalServerErrorException> {
    try {
      const compiledTemplate = Handlebars.compile(templateHtml);
      const finalHtml = compiledTemplate(cvData);
      return success(finalHtml);
    } catch (error) {
      let errorMessage = 'Could not compile CV template.';
      let errorStack: string | undefined;

      if (error instanceof Error) {
        errorMessage = `Failed to compile Handlebars template: ${error.message}`;
        errorStack = error.stack;
      } else if (typeof error === 'string') {
        errorMessage = `Failed to compile Handlebars template: ${error}`;
      } else if (
        error &&
        typeof (error as Record<string, unknown>).message === 'string'
      ) {
        errorMessage = `Failed to compile Handlebars template: ${(error as Record<string, unknown>).message as string}`;
        errorStack = (error as Record<string, unknown>).stack as
          | string
          | undefined;
      }
      this.logger.error(errorMessage, errorStack);
      return failure(new InternalServerErrorException(errorMessage));
    }
  }

  async getCvPreviewContent(
    auth0_user_id: string,
    cvId: string,
  ): Promise<Result<Prisma.JsonValue | null, HttpException>> {
    this.logger.log(
      `Fetching preview content for CV ID: ${cvId} for user ${auth0_user_id}`,
    );
    try {
      const cvMetadata = await this.prisma.cvMetadata.findUnique({
        where: {
          id: cvId,
          auth0_user_id: auth0_user_id,
        },
        select: {
          preview_content: true,
        },
      });

      if (!cvMetadata) {
        return failure(
          new NotFoundException(
            `CV with ID "${cvId}" not found for this user.`,
          ),
        );
      }
      return success(cvMetadata.preview_content);
    } catch (error) {
      this.logger.error(
        `Error fetching CV preview content for CV ID ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while fetching preview content for CV ID ${cvId}.`,
        ),
      );
    }
  }

  async createCvDraft(
    auth0_user_id: string,
    template_id: string,
    cv_name: string,
    job_description_context?: string,
    initial_content?: Partial<CvPreviewContentType>,
  ): Promise<Result<CvMetadata, HttpException>> {
    this.logger.log(
      `Creating new CV draft for user ${auth0_user_id} with template ${template_id}`,
    );
    try {
      const template = await this.templatesService.getTemplateById(template_id);
      if (!template) {
        return failure(
          new NotFoundException(`Template with ID ${template_id} not found.`),
        );
      }

      const defaultContent: CvPreviewContentType = {
        personal_details: {
          full_name: '',
          target_job_title: '',
          email: '',
          phone: '',
        },
        summary: '',
        experience: [],
        education: [],
        projects: [],
        skills: { categorized: [] },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      };

      const finalContent = merge(defaultContent, initial_content);

      const newCv = await this.prisma.cvMetadata.create({
        data: {
          auth0_user_id,
          template_id,
          cv_name: cv_name || 'Untitled CV',
          status: 'DRAFT',
          preview_content: finalContent as Prisma.JsonObject,
          job_description_context: job_description_context,
          is_favorite: false,
        },
      });
      this.logger.log(
        `Created new CV with ID: ${newCv.id} for user ${auth0_user_id}`,
      );
      return success(newCv);
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error creating CV draft for user ${auth0_user_id}: ${
          (error as Error).message
        }`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException('Could not create CV draft.'),
      );
    }
  }

  async updateCvDraft(
    auth0_user_id: string,
    cvId: string,
    updates: Partial<CvPreviewContentType>,
  ): Promise<Result<CvMetadata, HttpException>> {
    this.logger.log(
      `Updating CV draft for ID: ${cvId} for user ${auth0_user_id}`,
    );
    try {
      const existingCv = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id: auth0_user_id },
      });

      if (!existingCv) {
        return failure(
          new NotFoundException(
            `CV with ID "${cvId}" not found for this user. Cannot update draft.`,
          ),
        );
      }

      const currentContent =
        (existingCv.preview_content as CvPreviewContentType) || {};
      const newContent = mergeWith(
        {},
        currentContent,
        updates,
        (objValue, srcValue) => {
          if (Array.isArray(objValue)) {
            return srcValue as unknown;
          }
        },
      );

      const updatedCvMetadata = await this.prisma.cvMetadata.update({
        where: {
          id: cvId,
        },
        data: {
          preview_content: newContent as Prisma.JsonObject,
          status: 'DRAFT',
        },
      });
      return success(updatedCvMetadata);
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error updating CV draft for CV ID ${cvId}: ${
          (error as Error).message
        }`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while updating draft for CV ID ${cvId}.`,
        ),
      );
    }
  }
  async updateCvSection(
    auth0_user_id: string,
    cvId: string,
    updates: DeepPartial<CvPreviewContentType>,
  ): Promise<
    Result<
      CvMetadata & { preview_content: CvPreviewContentType },
      HttpException
    >
  > {
    this.logger.log(
      `Updating CV section for ID: ${cvId} for user ${auth0_user_id}`,
    );
    try {
      const existingCv = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id: auth0_user_id },
      });

      if (!existingCv) {
        return failure(
          new NotFoundException(
            `CV with ID "${cvId}" not found for this user. Cannot update section.`,
          ),
        );
      }

      const currentContent =
        (existingCv.preview_content as CvPreviewContentType) || {};

      const newContent = mergeWith(
        {},
        currentContent,
        updates,
        (objValue, srcValue) => {
          if (Array.isArray(objValue)) {
            return srcValue as unknown;
          }
        },
      );

      const updatedCvMetadata = await this.prisma.cvMetadata.update({
        where: {
          id: cvId,
        },
        data: {
          preview_content: newContent as Prisma.JsonObject,
          status: 'DRAFT',
        },
      });
      return success(
        updatedCvMetadata as CvMetadata & {
          preview_content: CvPreviewContentType;
        },
      );
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error updating CV section for CV ID ${cvId}: ${
          (error as Error).message
        }`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while updating section for CV ID ${cvId}.`,
        ),
      );
    }
  }

  async listCvsForUser(
    auth0_user_id: string,
    page: number,
    limit: number,
  ): Promise<PaginatedCvMetadataListDto> {
    this.logger.log(
      `Listing CVs for user ${auth0_user_id}, page ${page}, limit ${limit}`,
    );

    const skip = (page - 1) * limit;
    const take = limit;

    const [cvs, total] = await this.prisma.$transaction([
      this.prisma.cvMetadata.findMany({
        where: { auth0_user_id },
        skip,
        take,
        orderBy: { updated_at: 'desc' },
      }),
      this.prisma.cvMetadata.count({ where: { auth0_user_id } }),
    ]);

    return {
      data: cvs.map((cv) => ({
        ...cv,
      })),
      total,
      limit,
      page,
      totalPages: Math.ceil(total / limit),
    };
  }

  async listUserCvIdentifiers(
    auth0_user_id: string,
  ): Promise<
    Result<
      { cvId: string; cvName: string | null; lastUpdated: Date }[],
      HttpException
    >
  > {
    this.logger.log(`Listing CV identifiers for user ${auth0_user_id}`);
    try {
      const cvs = await this.prisma.cvMetadata.findMany({
        where: { auth0_user_id },
        select: {
          id: true,
          cv_name: true,
          updated_at: true,
        },
        orderBy: { updated_at: 'desc' },
      });
      const mappedCvs = cvs.map((cv) => ({
        cvId: cv.id,
        cvName: cv.cv_name,
        lastUpdated: cv.updated_at,
      }));
      return success(mappedCvs);
    } catch (error) {
      this.logger.error(
        `Error listing CV identifiers for user ${auth0_user_id}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          'An unexpected error occurred while listing CV identifiers.',
        ),
      );
    }
  }

  async getCvMetadataById(
    auth0_user_id: string,
    cvId: string,
  ): Promise<Result<CvMetadata, HttpException>> {
    this.logger.log(
      `Fetching CV metadata for ID: ${cvId} for user ${auth0_user_id}`,
    );
    try {
      const cvMetadata = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id },
      });
      if (!cvMetadata) {
        return failure(
          new NotFoundException(`CV with ID ${cvId} not found for this user.`),
        );
      }
      return success(cvMetadata);
    } catch (error) {
      this.logger.error(
        `Error fetching CV metadata for ID ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while fetching CV metadata for ID ${cvId}.`,
        ),
      );
    }
  }

  async getCvWithTemplate(
    auth0_user_id: string,
    cvId: string,
  ): Promise<Result<CvWithTemplateDto, HttpException>> {
    this.logger.log(
      `Fetching CV with template for ID: ${cvId} for user ${auth0_user_id}`,
    );
    try {
      const cvWithTemplate = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id },
        include: {
          template: {
            select: {
              id: true,
              name: true,
              html_structure: true,
              css_styles: true,
            },
          },
        },
      });

      if (!cvWithTemplate) {
        return failure(
          new NotFoundException(
            `CV with ID "${cvId}" not found for this user.`,
          ),
        );
      }

      // The result from Prisma should match the structure of CvWithTemplateDto
      // if the select statement is crafted correctly.
      return success(cvWithTemplate as unknown as CvWithTemplateDto);
    } catch (error) {
      this.logger.error(
        `Error fetching CV with template for ID ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while fetching CV with template for ID ${cvId}.`,
        ),
      );
    }
  }

  async generateAndStorePdf(
    auth0_user_id: string,
    cvId: string,
  ): Promise<
    Result<{ downloadUrl: string; pdfFileName: string }, HttpException>
  > {
    this.logger.log(
      `Generating PDF for CV ID: ${cvId} for user ${auth0_user_id}`,
    );
    try {
      const cvMetadataResult = await this.getCvMetadataById(
        auth0_user_id,
        cvId,
      );
      if (!cvMetadataResult.success) {
        return cvMetadataResult; // Propagate failure
      }
      const cvMetadata = cvMetadataResult.data;

      if (!cvMetadata.preview_content || !cvMetadata.template_id) {
        this.logger.error(
          `CV Metadata, preview_content, or template_id missing for CV ${cvId}`,
        );
        return failure(
          new NotFoundException(
            `CV data incomplete for PDF generation for CV ID ${cvId}.`,
          ),
        );
      }

      // Assuming templatesService.getTemplateById throws NotFoundException or returns null
      const templateDetails = await this.templatesService.getTemplateById(
        cvMetadata.template_id,
      );
      if (!templateDetails) {
        this.logger.error(
          `Template details not found for template ID ${cvMetadata.template_id}`,
        );
        return failure(
          new InternalServerErrorException(
            'Could not retrieve template for PDF generation.',
          ),
        );
      }

      let cvDataForTemplate: object;
      if (
        cvMetadata.preview_content &&
        typeof cvMetadata.preview_content === 'object' &&
        !Array.isArray(cvMetadata.preview_content)
      ) {
        cvDataForTemplate = cvMetadata.preview_content as object;
      } else {
        this.logger.warn(
          `CV preview_content for CV ${cvId} is not a suitable object. Using empty object for template. Content: ${JSON.stringify(cvMetadata.preview_content)}`,
        );
        cvDataForTemplate = {};
      }

      const compileResult = this.compileHtmlWithData(
        templateDetails.html_structure,
        cvDataForTemplate as Record<string, unknown>, // Cast to Record<string, unknown>
      );
      if (!compileResult.success) {
        return failure(compileResult.error); // Propagate failure from compileHtmlWithData
      }
      const finalHtml = compileResult.data;

      const pdfBuffer = await this.pdfGenerationService.generatePdf(
        finalHtml,
        templateDetails.css_styles,
      );

      const cvNameSlug = cvMetadata.cv_name
        ? cvMetadata.cv_name.toLowerCase().replace(/\s+/g, '_')
        : 'cv';
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const cvIdString = String(cvId);
      const pdfFileName = `cv_${cvNameSlug}_${timestamp}_${cvIdString.substring(0, 8)}.pdf`;
      const filePath = `users/${auth0_user_id}/cvs/${pdfFileName}`;

      const uploadResult = await this.storageService.upload(
        Buffer.from(pdfBuffer),
        filePath,
        'application/pdf',
      );

      await this.prisma.cvMetadata.update({
        where: { id: cvId, auth0_user_id },
        data: {
          pdf_storage_location_key: uploadResult.path,
          status: 'FINALIZED',
        },
      });

      this.logger.log(
        `PDF generated and stored for CV ID: ${cvId} at ${uploadResult.path}`,
      );
      return success({ downloadUrl: uploadResult.url, pdfFileName });
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error generating PDF for CV ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while generating or storing PDF for CV ID ${cvId}.`,
        ),
      );
    }
  }

  async getCvDownloadUrl(
    auth0_user_id: string,
    cvId: string,
  ): Promise<Result<string, HttpException>> {
    this.logger.log(
      `Fetching download URL for CV ID: ${cvId} for user ${auth0_user_id}`,
    );
    try {
      const cvMetadataResult = await this.getCvMetadataById(
        auth0_user_id,
        cvId,
      );
      if (!cvMetadataResult.success) {
        return cvMetadataResult; // Propagate failure
      }
      const cvMetadata = cvMetadataResult.data;

      if (!cvMetadata.pdf_storage_location_key) {
        return failure(
          new NotFoundException(
            `PDF not found for CV with ID ${cvId} for this user. Please generate the PDF first.`,
          ),
        );
      }
      // Assuming storageService.getDownloadUrl can throw, or returns a promise that can reject
      const downloadUrl = await this.storageService.getDownloadUrl(
        cvMetadata.pdf_storage_location_key,
      );
      return success(downloadUrl);
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error getting CV download URL for CV ID ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while getting download URL for CV ID ${cvId}.`,
        ),
      );
    }
  }

  async updateCvMetadata(
    auth0_user_id: string,
    cvId: string,
    updateDto: UpdateCvMetadataDto,
  ): Promise<Result<CvMetadata, HttpException>> {
    this.logger.log(
      `Updating CV metadata for ID: ${cvId} for user ${auth0_user_id}`,
    );
    try {
      const existingCv = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id },
      });
      if (!existingCv) {
        return failure(
          new NotFoundException(`CV with ID ${cvId} not found for this user.`),
        );
      }

      if (updateDto.template_id) {
        // Assuming templatesService.getTemplateById throws NotFoundException or returns null
        const template = await this.templatesService.getTemplateById(
          updateDto.template_id,
        );
        if (!template) {
          return failure(
            new NotFoundException(
              `Template with ID ${updateDto.template_id} not found.`,
            ),
          );
        }
      }

      const updatedCv = await this.prisma.cvMetadata.update({
        where: { id: cvId, auth0_user_id },
        data: {
          ...(updateDto.cv_name && { cv_name: updateDto.cv_name }),
          ...(updateDto.is_favorite !== undefined && {
            is_favorite: updateDto.is_favorite,
          }),
          ...(updateDto.template_id && { template_id: updateDto.template_id }),
        },
      });
      return success(updatedCv);
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error updating CV metadata for ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `Could not update CV metadata for CV ID ${cvId}.`,
        ),
      );
    }
  }

  async deleteCv(
    auth0_user_id: string,
    cvId: string,
  ): Promise<Result<void, HttpException>> {
    this.logger.log(`Deleting CV with ID: ${cvId} for user ${auth0_user_id}`);
    try {
      const cvMetadata = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id },
      });

      if (!cvMetadata) {
        return failure(
          new NotFoundException(`CV with ID ${cvId} not found for this user.`),
        );
      }

      if (cvMetadata.pdf_storage_location_key) {
        try {
          await this.storageService.delete(cvMetadata.pdf_storage_location_key);
          this.logger.log(
            `Deleted PDF from storage: ${cvMetadata.pdf_storage_location_key}`,
          );
        } catch (storageError) {
          let storageErrorMessage = `Failed to delete PDF from storage for CV ${cvId} (key: ${cvMetadata.pdf_storage_location_key})`;
          let storageErrorStack: string | undefined;
          if (storageError instanceof Error) {
            storageErrorMessage += `: ${storageError.message}`;
            storageErrorStack = storageError.stack;
          } else if (typeof storageError === 'string') {
            storageErrorMessage += `: ${storageError}`;
          } else if (
            storageError &&
            typeof (storageError as Record<string, unknown>).message ===
              'string'
          ) {
            storageErrorMessage += `: ${(storageError as Record<string, unknown>).message as string}`;
            storageErrorStack = (storageError as Record<string, unknown>)
              .stack as string | undefined;
          }
          this.logger.error(storageErrorMessage, storageErrorStack);
          // Log the storage error but proceed to delete metadata.
          // The overall operation is still considered successful if DB delete succeeds.
        }
      }

      await this.prisma.cvMetadata.delete({
        where: { id: cvId, auth0_user_id },
      });

      this.logger.log(`Successfully deleted CV metadata for ID: ${cvId}`);
      return success(undefined); // void success
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error deleting CV ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(`Could not delete CV ID ${cvId}.`),
      );
    }
  }
  async updateCvStatus(
    auth0_user_id: string,
    cvId: string,
    status: CvStatus,
  ): Promise<Result<CvMetadata, HttpException>> {
    this.logger.log(
      `Updating status for CV ID: ${cvId} to ${status} for user ${auth0_user_id}`,
    );
    try {
      // Ensure the CV exists and belongs to the user before updating
      const existingCv = await this.prisma.cvMetadata.findFirst({
        where: { id: cvId, auth0_user_id },
      });

      if (!existingCv) {
        return failure(
          new NotFoundException(`CV with ID ${cvId} not found for this user.`),
        );
      }

      const updatedCv = await this.prisma.cvMetadata.update({
        where: { id: cvId },
        data: { status },
      });
      return success(updatedCv);
    } catch (error) {
      this.logger.error(
        `Error updating status for CV ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `Could not update status for CV ID ${cvId}.`,
        ),
      );
    }
  }

  async duplicateCv(
    auth0_user_id: string,
    cvId: string,
  ): Promise<Result<CvMetadata, HttpException>> {
    this.logger.log(`Duplicating CV ID: ${cvId} for user ${auth0_user_id}`);
    try {
      const originalCv = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id },
      });

      if (!originalCv) {
        return failure(
          new NotFoundException(`CV with ID ${cvId} not found for this user.`),
        );
      }

      const newCv = await this.prisma.cvMetadata.create({
        data: {
          auth0_user_id,
          template_id: originalCv.template_id,
          cv_name: `${originalCv.cv_name || 'Untitled CV'} (Copy)`,
          status: 'DRAFT',
          preview_content:
            originalCv.preview_content === null
              ? Prisma.JsonNull
              : originalCv.preview_content,
          job_description_context: originalCv.job_description_context,
          is_favorite: false, // Duplicates are not favorited by default
        },
      });

      this.logger.log(
        `Created new CV with ID: ${newCv.id} as a duplicate of ${cvId}`,
      );
      return success(newCv);
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error duplicating CV ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(`Could not duplicate CV ID ${cvId}.`),
      );
    }
  }
}
