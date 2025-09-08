import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  Inject,
  HttpException,
  ConflictException,
  BadRequestException,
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
import {
  IStyleVariables,
  StyleGenerationService,
} from './style-generation.service';
import { TemplatesService } from './templates.service';
import {
  PaginatedCvMetadataListDto,
  UpdateCvMetadataDto,
  CvWithTemplateDto,
} from './dto/cv.dto';
import { CvPreviewContentType } from '../agent/schemas/cv-preview-content.schema';
import { merge } from 'lodash';
import { DeepPartial } from 'src/common/types/deep-partial.type';
import { LoggerService } from '../logger/logger.service';

interface SkillCategory {
  category_name: string;
  skill_list: string[];
}

@Injectable()
export class CvService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_SERVICE)
    private readonly storageService: StorageService,
    private readonly pdfGenerationService: PdfGenerationService,
    private readonly templatesService: TemplatesService,
    private readonly styleGenerationService: StyleGenerationService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('cv');
    this.registerHandlebarsHelpers();
  }

  private registerHandlebarsHelpers() {
    Handlebars.registerHelper('formatDate', (dateString, endDateString) => {
      if (typeof dateString !== 'string' || !dateString) {
        return '';
      }

      const formatDatePart = (datePart: string): string => {
        if (!datePart) return '';
        try {
          const dateObj = new Date(datePart);
          if (isNaN(dateObj.getTime())) {
            if (/^\d{4}$/.test(datePart)) {
              const yearDateObj = new Date(`${datePart}-01-02`);
              return yearDateObj.toLocaleDateString('en-US', {
                year: 'numeric',
              });
            }
            return datePart;
          }

          if (/^\d{4}$/.test(datePart)) {
            return dateObj.toLocaleDateString('en-US', { year: 'numeric' });
          }

          return dateObj.toLocaleDateString('en-US', {
            month: 'long',
            year: 'numeric',
          });
        } catch (e) {
          this.logger.warn(
            `Handlebars 'formatDate' helper caught an error: ${
              e instanceof Error ? e.message : String(e)
            }`,
          );
          return datePart;
        }
      };

      let output = formatDatePart(dateString);

      if (typeof endDateString === 'string' && endDateString) {
        if (endDateString.toLowerCase() === 'present') {
          output += ' – Present';
        } else {
          output += ' – ' + formatDatePart(endDateString);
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
    Handlebars.registerHelper(
      'ifHasTechnicalSkills',
      function (
        this: CvPreviewContentType,
        categorizedSkills: SkillCategory[],
        options: Handlebars.HelperOptions,
      ) {
        if (!Array.isArray(categorizedSkills)) {
          return options.inverse(this);
        }
        const hasTechSkills = categorizedSkills.some(
          (category) =>
            category &&
            category.category_name.toLowerCase() !== 'soft skills' &&
            category.skill_list.length > 0,
        );
        if (hasTechSkills) {
          return options.fn(this);
        } else {
          return options.inverse(this);
        }
      },
    );
    Handlebars.registerHelper(
      'render_section',
      function (
        this: { section_visibility?: Record<string, boolean> },
        sectionKey: string,
        options: Handlebars.HelperOptions,
      ) {
        const sectionVisibility = this.section_visibility;
        const isVisible = sectionVisibility
          ? sectionVisibility[sectionKey] === true
          : false;

        if (isVisible) {
          return options.fn(this);
        } else {
          return options.inverse(this);
        }
      },
    );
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
    chat_session_id?: string,
    sections_to_include?: string[],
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
        about_me: {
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

      // Get section visibility (default to all visible if not set)
      const defaultSectionVisibility = {
        about_me: true,
        summary: true,
        experience: true,
        education: true,
        projects: true,
        skills: true,
        certifications: true,
        awards: true,
        publications: true,
        volunteer_experience: true,
        languages: true,
      };

      const sectionVisibility = { ...defaultSectionVisibility };
      if (sections_to_include) {
        // Explicitly set visibility for each section based on the input
        Object.keys(defaultSectionVisibility).forEach((key) => {
          sectionVisibility[key as keyof typeof defaultSectionVisibility] =
            sections_to_include.includes(
              key as keyof typeof defaultSectionVisibility,
            );
        });
      }

      const newCv = await this.prisma.cvMetadata.create({
        data: {
          auth0_user_id,
          template_id,
          cv_name: cv_name || 'Untitled CV',
          status: 'DRAFT',
          preview_content: finalContent as Prisma.JsonObject,
          job_description_context: job_description_context,
          is_favorite: false,
          chat_session_id: chat_session_id,
          section_visibility: sectionVisibility as Prisma.JsonObject,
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

      const newContent = merge({}, currentContent, updates);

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

  /**
   * Atomically update a CV section with optimistic locking and retry mechanism
   */
  async updateCvSection(
    auth0_user_id: string,
    cvId: string,
    updates: DeepPartial<CvPreviewContentType>,
    maxRetries: number = 3,
  ): Promise<
    Result<
      CvMetadata & { preview_content: CvPreviewContentType },
      HttpException
    >
  > {
    this.logger.log(
      `Updating CV section for ID: ${cvId} for user ${auth0_user_id} (max retries: ${maxRetries})`,
    );

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        // Use a transaction to ensure atomicity
        const result = await this.prisma.$transaction(async (tx) => {
          // Fetch current CV with updated_at for optimistic locking
          const existingCv = await tx.cvMetadata.findUnique({
            where: { id: cvId, auth0_user_id: auth0_user_id },
            select: {
              id: true,
              preview_content: true,
              updated_at: true,
            },
          });

          if (!existingCv) {
            throw new NotFoundException(
              `CV with ID "${cvId}" not found for this user. Cannot update section.`,
            );
          }

          const currentContent =
            (existingCv.preview_content as CvPreviewContentType) || {};

          // Deep merge the updates with current content
          const newContent = this.deepMergeContent(currentContent, updates);

          // Update with optimistic locking using updated_at
          const updatedCvMetadata = await tx.cvMetadata.updateMany({
            where: {
              id: cvId,
              auth0_user_id: auth0_user_id,
              updated_at: existingCv.updated_at, // Optimistic lock
            },
            data: {
              preview_content: newContent as Prisma.JsonObject,
              status: 'DRAFT',
            },
          });

          // Check if the update actually happened (optimistic lock check)
          if (updatedCvMetadata.count === 0) {
            throw new ConflictException(
              'CV was modified by another operation. Please retry.',
            );
          }

          // Fetch and return the updated CV
          const finalCv = await tx.cvMetadata.findUnique({
            where: { id: cvId },
          });

          return finalCv as CvMetadata & {
            preview_content: CvPreviewContentType;
          };
        });

        this.logger.log(
          `Successfully updated CV section for ID: ${cvId} on attempt ${attempt}`,
        );
        return success(result);
      } catch (error) {
        if (error instanceof ConflictException && attempt < maxRetries) {
          this.logger.warn(
            `Optimistic lock conflict for CV ${cvId}, attempt ${attempt}/${maxRetries}. Retrying...`,
          );
          // Add exponential backoff
          await new Promise((resolve) =>
            setTimeout(resolve, Math.pow(2, attempt) * 100),
          );
          continue;
        }

        if (error instanceof HttpException) {
          return failure(error);
        }

        this.logger.error(
          `Error updating CV section for CV ID ${cvId} on attempt ${attempt}: ${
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

    return failure(
      new InternalServerErrorException(
        `Failed to update CV section after ${maxRetries} attempts due to concurrent modifications.`,
      ),
    );
  }

  /**
   * Deep merge content with proper array handling for CV sections
   */
  private deepMergeContent(
    current: CvPreviewContentType,
    updates: DeepPartial<CvPreviewContentType>,
  ): CvPreviewContentType {
    const result = { ...current };

    for (const [key, value] of Object.entries(updates)) {
      if (value === undefined) continue;

      const typedKey = key as keyof CvPreviewContentType;

      if (Array.isArray(value)) {
        // For arrays, replace entirely (this is the expected behavior for CV sections)
        (result as Record<string, unknown>)[typedKey] = value;
      } else if (value && typeof value === 'object' && !Array.isArray(value)) {
        // For objects, deep merge
        if (result[typedKey] && typeof result[typedKey] === 'object') {
          (result as Record<string, unknown>)[typedKey] = merge(
            {},
            result[typedKey],
            value,
          );
        } else {
          (result as Record<string, unknown>)[typedKey] = value;
        }
      } else {
        // For primitives, replace
        (result as Record<string, unknown>)[typedKey] = value;
      }
    }

    return result;
  }

  /**
   * Get merged styles for a CV (template base + CV overrides)
   */
  async getMergedStylesForCv(
    auth0_user_id: string,
    cvId: string,
  ): Promise<
    Result<
      {
        mergedStyles: IStyleVariables;
        baseCss: string;
        sectionVisibility: Record<string, boolean>;
      },
      HttpException
    >
  > {
    this.logger.log(
      `Getting merged styles for CV ID: ${cvId} for user ${auth0_user_id}`,
    );

    try {
      const cvWithTemplate = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id },
        include: {
          template: {
            select: {
              style_variables: true,
              base_css: true,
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

      // Get base styles from template
      const baseStyles =
        (cvWithTemplate.template
          ?.style_variables as unknown as IStyleVariables) ||
        ({} as IStyleVariables);

      // Get style overrides from CV
      const styleOverrides =
        (cvWithTemplate.style_overrides as unknown as IStyleVariables) ||
        ({} as IStyleVariables);

      // Merge base template styles with CV-specific overrides
      const mergedStyles = merge({}, baseStyles, styleOverrides);

      // Get section visibility (default to all visible if not set)
      const defaultSectionVisibility = {
        experience: true,
        education: true,
        skills: true,
        projects: true,
        certifications: true,
        awards: true,
        publications: true,
        volunteer_experience: true,
        languages: true,
      };

      const sectionVisibility = merge(
        {},
        defaultSectionVisibility,
        (cvWithTemplate.section_visibility as Record<string, boolean>) || {},
      ) as Record<string, boolean>;

      return success({
        mergedStyles,
        baseCss: cvWithTemplate.template?.base_css || '',
        sectionVisibility,
      });
    } catch (error) {
      this.logger.error(
        `Error getting merged styles for CV ID ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while getting merged styles for CV ID ${cvId}.`,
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
              html_template: true,
              style_variables: true,
              base_css: true,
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

      const cvDataForTemplate = {
        ...(cvMetadata.preview_content as object),
        section_visibility: cvMetadata.section_visibility,
      };

      const compileResult = this.compileHtmlWithData(
        templateDetails.html_template,
        cvDataForTemplate as Record<string, unknown>, // Cast to Record<string, unknown>
      );
      if (!compileResult.success) {
        return failure(compileResult.error); // Propagate failure from compileHtmlWithData
      }
      const finalHtml = compileResult.data;

      // Merge base template styles with CV-specific overrides
      const baseStyles =
        (templateDetails.style_variables as unknown as IStyleVariables) ||
        ({} as IStyleVariables);
      const styleOverrides =
        (cvMetadata.style_overrides as unknown as IStyleVariables) ||
        ({} as IStyleVariables);
      const mergedStyles = merge({}, baseStyles, styleOverrides);

      let styleVariables: IStyleVariables | undefined = undefined;
      if (this.styleGenerationService.isValidStyleVariables(mergedStyles)) {
        styleVariables = mergedStyles;
      } else {
        this.logger.warn(
          `Template CSS styles for template ID ${templateDetails.id} do not conform to IStyleVariables interface. Using minimal default styles.`,
        );
        // Fallback to a minimal default IStyleVariables object
        styleVariables = {
          typography: {
            fontFamily: 'sans-serif',
            fontSize: {
              base: '10pt',
              heading1: '20pt',
              heading2: '14pt',
              heading3: '12pt',
              small: '9pt',
            },
            fontWeight: {
              normal: '400',
              bold: '700',
              semibold: '600',
              light: '300',
            },
            lineHeight: '1.5',
            letterSpacing: 'normal',
          },
          colors: {
            primary: '#000000',
            secondary: '#333333',
            accent: '#007bff',
            text: {
              primary: '#000000',
              secondary: '#333333',
              disabled: '#999999',
            },
            background: {
              primary: '#ffffff',
              secondary: '#f0f0f0',
              paper: '#ffffff',
            },
            border: '#cccccc',
          },
          layout: {
            margin: { page: '1cm', section: '0.5rem', element: '0.2rem' },
            padding: { page: '0', section: '0.5rem', element: '0.2rem' },
            spacing: {
              xs: '0.1rem',
              sm: '0.2rem',
              md: '0.5rem',
              lg: '1rem',
              xl: '2rem',
            },
            borderRadius: '0.2rem',
            borderWidth: '1px',
          },
          breakpoints: { mobile: '320px', tablet: '768px', desktop: '1024px' },
        };
      }

      const pdfBuffer = await this.pdfGenerationService.generatePdf(
        finalHtml,
        styleVariables,
        templateDetails.base_css,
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

  // New: Update CV customization (style_overrides and section_visibility) and optional template switch
  async updateCvCustomization(
    auth0_user_id: string,
    cvId: string,
    customization: {
      style_overrides?: Record<string, unknown>;
      section_visibility?: Record<string, boolean>;
      template_id?: string;
    },
  ): Promise<Result<CvMetadata, HttpException>> {
    this.logger.log(
      `Updating CV customization for ID: ${cvId} for user ${auth0_user_id}`,
    );
    try {
      const existingCv = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id },
        include: {
          template: {
            select: { style_variables: true, base_css: true },
          },
        },
      });

      if (!existingCv) {
        return failure(
          new NotFoundException(`CV with ID ${cvId} not found for this user.`),
        );
      }

      // Validate style_overrides if provided
      if (
        customization.style_overrides &&
        Object.keys(customization.style_overrides).length > 0 && // Allow empty object
        !this.styleGenerationService.isValidStyleVariables(
          customization.style_overrides as unknown as IStyleVariables,
        )
      ) {
        return failure(
          new BadRequestException('Invalid style_overrides structure'),
        );
      }

      // Validate template switch if provided
      if (customization.template_id) {
        const newTemplate = await this.prisma.template.findUnique({
          where: { id: customization.template_id },
        });
        if (!newTemplate) {
          return failure(
            new NotFoundException(
              `Template with ID ${customization.template_id} not found.`,
            ),
          );
        }
      }

      // Merge styles: template base style_variables + cv style_overrides
      const baseStyles =
        (existingCv.template?.style_variables as unknown as IStyleVariables) ||
        ({} as IStyleVariables);
      const overrides =
        (customization.style_overrides as unknown as IStyleVariables) ||
        (existingCv.style_overrides as unknown as IStyleVariables) ||
        ({} as IStyleVariables);
      // Merge styles for potential validation (currently unused)
      merge({}, baseStyles, overrides);

      const updatedCv = await this.prisma.cvMetadata.update({
        where: { id: cvId, auth0_user_id },
        data: {
          ...(customization.template_id && {
            template_id: customization.template_id,
          }),
          ...(customization.style_overrides && {
            style_overrides:
              customization.style_overrides as unknown as Prisma.JsonObject,
          }),
          ...(customization.section_visibility && {
            section_visibility:
              customization.section_visibility as unknown as Prisma.JsonObject,
          }),
          updated_at: new Date(),
        },
      });

      return success(updatedCv);
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error updating CV customization for ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `Could not update CV customization for CV ID ${cvId}.`,
        ),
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
          style_overrides:
            originalCv.style_overrides === null
              ? Prisma.JsonNull
              : originalCv.style_overrides,
          section_visibility:
            originalCv.section_visibility === null
              ? Prisma.JsonNull
              : originalCv.section_visibility,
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
