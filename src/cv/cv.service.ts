import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  Inject,
  HttpException,
  ConflictException,
  UnprocessableEntityException,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { Result, success, failure } from '../common/types/result.type';
import { CvMetadata, Prisma, CvStatus } from '@prisma/client';
import type { StorageService } from '../storage/storage.service.interface';
import { STORAGE_SERVICE } from '../storage/storage.service.interface';
import { PdfGenerationService } from './pdf-generation.service';
import type { StyleVariables } from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { TemplatesService } from './templates.service';
import { ThumbnailGenerationService } from './thumbnail-generation.service';
import { ThumbnailDebounceService } from './thumbnail-debounce.service';
import { UserPhotoService, withPhoto } from './user-photo.service';
import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import {
  PaginatedCvMetadataListDto,
  UpdateCvMetadataDto,
  CvWithTemplateDto,
} from './dto/cv.dto';
import {
  CvPreviewContentType,
  SectionMetadataRecord,
  SectionMetadataType,
} from '../agent/schemas/cv-preview-content.schema';
import { merge } from 'lodash';
import type { ComposedTemplate } from './template-composition.service';
import type { DeepPartial } from 'src/common/types/deep-partial.type';
import { LoggerService } from '../logger/logger.service';
import { HandlebarsService, RenderLimitError } from './handlebars.service';
import { sanitizeUserIdForStorage } from '../common/utils/path-sanitization.utils';
import {
  CV_THUMBNAIL_CACHE_CONTROL,
  CV_THUMBNAIL_CONTENT_TYPE,
  CV_THUMBNAIL_HEIGHT,
  CV_THUMBNAIL_WEBP_QUALITY,
  CV_THUMBNAIL_WIDTH,
  cvThumbnailPath,
  hasCvContent,
  isOwnCvThumbnailPath,
  needsCvThumbnail,
  saveCvThumbnailKey,
} from './cv-thumbnail.store';
import type { RoleCategory } from '../jobs/shared/types/job-requirements.types';
import { cvSeniority } from './cv-seniority.util';
import { MANUAL_POSTING_SOURCE } from '../jobs/shared/postings/posting.constants';

/**
 * A client's `expected_updated_at` is no longer the CV's revision: another tab
 * or the agent saved first. Unlike the lock conflict inside a write, retrying
 * cannot help, so it is never retried.
 */
class CvChangedElsewhereException extends ConflictException {
  constructor() {
    super('This CV changed elsewhere.');
  }
}

/** True when the client named a revision (ms precision) that is not the current one. */
const isStaleRevision = (current: Date, expected?: string): boolean =>
  !!expected && new Date(expected).getTime() !== current.getTime();

const isRecordNotFound = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2025';

/** Reads and conditional writes `updateCvStatus` tries before a 409. */
const CV_STATUS_WRITE_ATTEMPTS = 3;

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
    private readonly handlebarsService: HandlebarsService,
    private readonly thumbnailGenerationService: ThumbnailGenerationService,
    @Inject(forwardRef(() => ThumbnailDebounceService))
    private readonly thumbnailDebounceService: ThumbnailDebounceService,
    private readonly userPhotoService: UserPhotoService,
  ) {}

  compileHtmlWithData(
    templateHtml: string,
    cvData: Record<string, unknown>,
  ): Result<string, HttpException> {
    try {
      const finalHtml = this.handlebarsService.compile(templateHtml, cvData);
      return success(finalHtml);
    } catch (error) {
      // The page asks for too much work: the user can shorten the CV
      if (error instanceof RenderLimitError) {
        this.logger.warn(error.message);
        return failure(
          new UnprocessableEntityException({
            message: error.message,
            code: 'TEMPLATE_RENDER_FAILED',
          }),
        );
      }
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
        errorMessage = `Failed to compile Handlebars template: ${
          (error as Record<string, unknown>).message as string
        }`;
        errorStack = (error as Record<string, unknown>).stack as
          string | undefined;
      }
      this.logger.error(errorMessage, errorStack);
      return failure(new InternalServerErrorException(errorMessage));
    }
  }

  /**
   * Compiles with the CV's photo (its own, else the profile's). A template
   * stored with a photo spot reads the photo first and compiles once. For any
   * other the photo is read only when a first compile with the placeholder
   * shows a photo spot, and the page is compiled again: the output decides.
   * A CV without a photo gets the placeholder result. `usesPhoto` says a
   * photo was printed.
   * @throws when the photo file cannot be read; callers decide what that means.
   */
  private async compileWithUserPhoto(
    auth0_user_id: string,
    cvId: string,
    templateHtml: string,
    data: Record<string, unknown>,
    hasPhotoSpot?: boolean,
  ): Promise<Result<{ html: string; usesPhoto: boolean }, HttpException>> {
    if (hasPhotoSpot) {
      const photo = await this.userPhotoService.dataUriFor(auth0_user_id, cvId);
      const compiled = this.compileHtmlWithData(
        templateHtml,
        withPhoto(data, photo),
      );
      if (!compiled.success) return compiled;
      return success({
        html: compiled.data,
        usesPhoto: photo !== null && compiled.data.includes(photo),
      });
    }
    const placeholder = this.compileHtmlWithData(
      templateHtml,
      withPhoto(data, null),
    );
    if (!placeholder.success) return placeholder;
    const plain = { html: placeholder.data, usesPhoto: false };
    if (!plain.html.includes(PLACEHOLDER_PHOTO)) return success(plain);
    const photo = await this.userPhotoService.dataUriFor(auth0_user_id, cvId);
    if (!photo) return success(plain);
    const compiled = this.compileHtmlWithData(
      templateHtml,
      withPhoto(data, photo),
    );
    return compiled.success
      ? success({ html: compiled.data, usesPhoto: true })
      : compiled;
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
        `Error fetching CV preview content for CV ID ${cvId}: ${
          (error as Error).message
        }`,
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
    job_description?: string,
    job_title?: string,
    company_name?: string,
    job_post_url?: string,
    initial_content?: Partial<CvPreviewContentType>,
    chat_session_id?: string,
    sections_to_include?: string[],
    section_metadata?: Record<string, SectionMetadataType>,
    role_category?: RoleCategory | null, // only Tailor CV knows the role
  ): Promise<Result<CvMetadata, HttpException>> {
    this.logger.log(
      `Creating new CV draft for user ${auth0_user_id} with template ${template_id}`,
    );
    this.logger.log(
      `Job context - title: ${job_title}, company: ${company_name}, url: ${job_post_url}`,
    );
    try {
      // Throws NotFound or Forbidden: the catch below turns it into a failure
      await this.templatesService.assertCanUseTemplate(
        template_id,
        auth0_user_id,
      );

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

      // Merge default section metadata with provided section_metadata if any
      const defaultSectionMetadata: SectionMetadataRecord = {
        about_me: { title: 'About Me' },
        summary: { title: 'Summary' },
        experience: { title: 'Experience' },
        education: { title: 'Education' },
        projects: { title: 'Projects' },
        skills: { title: 'Skills' },
        certifications: { title: 'Certifications' },
        awards: { title: 'Awards' },
        publications: { title: 'Publications' },
        volunteer_experience: { title: 'Volunteer Experience' },
        languages: { title: 'Languages' },
      };
      const finalSectionMetadata = merge(
        {},
        defaultSectionMetadata,
        section_metadata,
      );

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
            sections_to_include.includes(key);
        });
      }

      // The photo key is read under the user's photo lock: a profile photo
      // dropped meanwhile is not copied into the new row
      const newCv = await this.userPhotoService.withPhotoLock(
        auth0_user_id,
        async (tx) =>
          tx.cvMetadata.create({
            data: {
              auth0_user_id,
              template_id,
              cv_name: cv_name || 'Untitled CV',
              status: 'DRAFT',
              preview_content: finalContent,
              job_description: job_description,
              job_title: job_title,
              seniority: cvSeniority(job_title),
              role_category: role_category ?? null,
              company_name: company_name,
              job_post_url: job_post_url,
              is_favorite: false,
              chat_session_id: chat_session_id,
              section_visibility: sectionVisibility,
              section_metadata: finalSectionMetadata,
              // Starts from the profile photo, and keeps it if that changes
              ...(await this.userPhotoService.profileColumns(
                auth0_user_id,
                tx,
              )),
            },
          }),
      );
      this.logger.log(
        `Created new CV with ID: ${newCv.id} for user ${auth0_user_id}`,
      );
      this.logger.log(
        `Saved CV job context - title: ${newCv.job_title}, company: ${newCv.company_name}, url: ${newCv.job_post_url}`,
      );
      // A new CV with content gets its thumbnail too (an empty draft gets one
      // with the AI's first writes, which schedule it).
      if (hasCvContent(finalContent)) {
        this.thumbnailDebounceService.scheduleCvThumbnailGeneration(
          auth0_user_id,
          newCv.id,
        );
      }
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

  async updateCvContent(
    auth0_user_id: string,
    cvId: string,
    payload: {
      preview_content?: DeepPartial<CvPreviewContentType>;
      section_metadata?: DeepPartial<SectionMetadataRecord>;
      /** The `updated_at` the client last saw; a different one is a 409. */
      expected_updated_at?: string;
    },
    maxRetries = 3,
  ): Promise<Result<CvMetadata, HttpException>> {
    this.logger.log(
      `Updating CV content for ID: ${cvId} for user ${auth0_user_id}`,
    );

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const result = await this.prisma.$transaction(async (tx) => {
          const existingCv = await tx.cvMetadata.findUnique({
            where: { id: cvId, auth0_user_id },
            select: {
              preview_content: true,
              updated_at: true,
            },
          });

          if (!existingCv) {
            throw new NotFoundException(
              `CV with ID "${cvId}" not found for this user.`,
            );
          }

          if (
            isStaleRevision(existingCv.updated_at, payload.expected_updated_at)
          ) {
            throw new CvChangedElsewhereException();
          }

          const dataToUpdate: Prisma.CvMetadataUpdateInput = {};

          if (payload.preview_content) {
            // FIXED: Replace entire content instead of merging when payload is provided
            // The frontend sends the complete current state, so we should replace rather than merge
            // This prevents_deleted_fields_in_frontend from being restored during the merge
            dataToUpdate.preview_content =
              payload.preview_content as Prisma.JsonObject;
          }

          if (payload.section_metadata) {
            // Like preview_content, the frontend sends the whole section
            // metadata, so replace it (a merge could never remove a key)
            dataToUpdate.section_metadata = payload.section_metadata;
          }

          if (Object.keys(dataToUpdate).length === 0) {
            // Nothing to update
            return await tx.cvMetadata.findUnique({ where: { id: cvId } });
          }

          dataToUpdate.status = 'DRAFT';

          const updatedResult = await tx.cvMetadata.updateMany({
            where: {
              id: cvId,
              auth0_user_id,
              updated_at: existingCv.updated_at, // Optimistic lock
            },
            data: dataToUpdate,
          });

          if (updatedResult.count === 0) {
            throw new ConflictException(
              'CV was modified by another operation. Please retry.',
            );
          }

          return await tx.cvMetadata.findUnique({ where: { id: cvId } });
        });

        this.logger.log(
          `Successfully updated CV content for ID: ${cvId} on attempt ${attempt}`,
        );

        // Trigger debounced thumbnail generation after user manual content save
        this.thumbnailDebounceService.scheduleCvThumbnailGeneration(
          auth0_user_id,
          cvId,
        );

        return success(result as CvMetadata);
      } catch (error) {
        if (
          error instanceof ConflictException &&
          !(error instanceof CvChangedElsewhereException) &&
          attempt < maxRetries
        ) {
          this.logger.warn(
            `Optimistic lock conflict for CV ${cvId}, attempt ${attempt}/${maxRetries}. Retrying...`,
          );
          await new Promise((resolve) =>
            setTimeout(resolve, 100 * Math.pow(2, attempt)),
          );
          continue;
        }

        if (error instanceof HttpException) {
          return failure(error);
        }

        this.logger.error(
          `Error updating CV content for CV ID ${cvId}: ${
            (error as Error).message
          }`,
          (error as Error).stack,
        );
        return failure(
          new InternalServerErrorException(
            'An unexpected error occurred while updating CV content.',
          ),
        );
      }
    }

    return failure(
      new InternalServerErrorException(
        `Failed to update CV content after ${maxRetries} attempts.`,
      ),
    );
  }

  async patchCvContent(
    auth0_user_id: string,
    cvId: string,
    payload: {
      preview_content?: DeepPartial<CvPreviewContentType>;
      section_metadata?: DeepPartial<SectionMetadataRecord>;
    },
    maxRetries = 3,
  ): Promise<Result<CvMetadata, HttpException>> {
    this.logger.log(
      `Patching CV content for ID: ${cvId} for user ${auth0_user_id}`,
    );

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const result = await this.prisma.$transaction(async (tx) => {
          const existingCv = await tx.cvMetadata.findUnique({
            where: { id: cvId, auth0_user_id },
            select: {
              preview_content: true,
              section_metadata: true,
              updated_at: true,
            },
          });

          if (!existingCv) {
            throw new NotFoundException(
              `CV with ID "${cvId}" not found for this user.`,
            );
          }

          const dataToUpdate: Prisma.CvMetadataUpdateInput = {};

          if (payload.preview_content) {
            const currentContent =
              (existingCv.preview_content as CvPreviewContentType) || {};
            const newContent = this.deepMergeContent(
              currentContent,
              payload.preview_content,
            );
            dataToUpdate.preview_content = newContent;
          }

          if (payload.section_metadata) {
            const currentSectionMetadata =
              (existingCv.section_metadata as SectionMetadataRecord) || {};
            const newSectionMetadata = merge(
              {},
              currentSectionMetadata,
              payload.section_metadata,
            );
            dataToUpdate.section_metadata = newSectionMetadata;
          }

          if (Object.keys(dataToUpdate).length === 0) {
            return await tx.cvMetadata.findUnique({ where: { id: cvId } });
          }

          dataToUpdate.status = 'DRAFT';

          const updatedResult = await tx.cvMetadata.updateMany({
            where: {
              id: cvId,
              auth0_user_id,
              updated_at: existingCv.updated_at, // Optimistic lock
            },
            data: dataToUpdate,
          });

          if (updatedResult.count === 0) {
            throw new ConflictException(
              'CV was modified by another operation. Please retry.',
            );
          }

          return await tx.cvMetadata.findUnique({ where: { id: cvId } });
        });

        this.logger.log(
          `Successfully patched CV content for ID: ${cvId} on attempt ${attempt}`,
        );

        // Agent CV writes land here rather than in updateCvContent, so the
        // thumbnail must be scheduled on this path too.
        this.thumbnailDebounceService.scheduleCvThumbnailGeneration(
          auth0_user_id,
          cvId,
        );

        return success(result as CvMetadata);
      } catch (error) {
        if (error instanceof ConflictException && attempt < maxRetries) {
          this.logger.warn(
            `Optimistic lock conflict for CV ${cvId}, attempt ${attempt}/${maxRetries}. Retrying...`,
          );
          await new Promise((resolve) =>
            setTimeout(resolve, 100 * Math.pow(2, attempt)),
          );
          continue;
        }

        if (error instanceof HttpException) {
          return failure(error);
        }

        this.logger.error(
          `Error patching CV content for CV ID ${cvId}: ${
            (error as Error).message
          }`,
          (error as Error).stack,
        );
        return failure(
          new InternalServerErrorException(
            'An unexpected error occurred while patching CV content.',
          ),
        );
      }
    }

    return failure(
      new InternalServerErrorException(
        `Failed to patch CV content after ${maxRetries} attempts.`,
      ),
    );
  }

  /**
   * Enhanced deep merge content with proper array handling for ALL nested arrays
   * AND field deletion support for undefined values
   * This is the comprehensive fix for nested array deletion bugs AND field deletion bugs
   */
  private deepMergeContent(
    current: CvPreviewContentType,
    updates: DeepPartial<CvPreviewContentType>,
  ): CvPreviewContentType {
    const result = { ...current };

    for (const [key, value] of Object.entries(updates)) {
      const typedKey = key as keyof CvPreviewContentType;

      // NEW: Handle explicit deletion with undefinedFieldValue === undefined
      if (value === undefined) {
        this.logger.log(
          `DEBUG: Deleting field '${typedKey}' (value is undefined)`,
        );
        delete (result as Record<string, unknown>)[typedKey];
        continue;
      }

      if (Array.isArray(value)) {
        // DEBUG LOG: Log array processing
        this.logger.log(
          `DEBUG: Processing top-level array for key '${typedKey}'. Current array length: ${
            Array.isArray(result[typedKey])
              ? (result[typedKey] as unknown[]).length
              : 'N/A'
          }. New array length: ${value.length}`,
        );
        this.logger.log(
          `DEBUG: New array content for '${typedKey}': ${JSON.stringify(
            value,
          )}`,
        );

        // For top-level arrays, replace entirely (this is the expected behavior for CV sections)
        (result as Record<string, unknown>)[typedKey] = value;
      } else if (value && typeof value === 'object' && !Array.isArray(value)) {
        // For objects, use smart deep merge to handle nested arrays and field deletions properly
        this.logger.log(
          `DEBUG: Processing object for key '${typedKey}' - using smart deep merge`,
        );
        (result as Record<string, unknown>)[typedKey] = this.smartDeepMerge(
          result[typedKey],
          value,
          typedKey,
        );
      } else {
        // For primitives, replace
        (result as Record<string, unknown>)[typedKey] = value;
      }
    }

    return result;
  }

  /**
   * Smart deep merge that properly handles ALL nested arrays AND field deletions
   * This is the comprehensive fix for ALL nested array deletion bugs (about_me.links, experience.highlights, etc.)
   * AND field deletion bugs (summary, about_me.email, etc.)
   */
  private smartDeepMerge(
    current: unknown,
    updates: unknown,
    path = '',
  ): unknown {
    // NEW: Handle explicit field deletion - undefined means delete this field
    if (updates === undefined) {
      this.logger.log(`SMART_MERGE: Deleting field at path '${path}'`);
      return undefined;
    }

    // Base case: if updates is null, return current
    if (updates === null) {
      return current;
    }

    // Base case: if current is undefined or null, return updates
    if (current === undefined || current === null) {
      return updates;
    }

    // CRITICAL FIX: If updates is an array, replace entirely
    if (Array.isArray(updates)) {
      this.logger.log(
        `SMART_MERGE: Replacing array at path '${path}'. ` +
          `Current length: ${Array.isArray(current) ? current.length : 'N/A'}, ` +
          `New length: ${updates.length}`,
      );
      return updates;
    }

    // If updates is an object, recurse
    if (
      typeof updates === 'object' &&
      updates !== null &&
      !Array.isArray(updates) &&
      typeof current === 'object' &&
      current !== null &&
      !Array.isArray(current)
    ) {
      const result: Record<string, unknown> = { ...current };

      for (const [key, value] of Object.entries(updates)) {
        const currentPath = path ? `${path}.${key}` : key;
        result[key] = this.smartDeepMerge(
          (current as Record<string, unknown>)[key],
          value,
          currentPath,
        );
      }

      return result;
    }

    // For primitives, replace
    return updates;
  }

  /**
   * Generate a human-friendly filename for CV PDFs
   * Format: {FullName}_{CompanyName}_{JobTitle}_{Month-Year}_{CV_ID_Short}.pdf
   * Falls back to CV name if company/job info is missing
   * Includes short CV ID to ensure uniqueness
   */
  private generateHumanFriendlyFilename(cvMetadata: CvMetadata): string {
    const sanitize = (str: string): string => {
      return str
        .replace(/[^a-zA-Z0-9\s-]/g, '') // Remove special chars except spaces and hyphens
        .replace(/\s+/g, '_') // Replace spaces with underscores
        .substring(0, 50); // Limit length
    };

    // Get user's full name from preview_content
    let fullName = '';
    if (cvMetadata.preview_content) {
      const previewContent = cvMetadata.preview_content as {
        about_me?: { full_name?: string };
      };
      if (previewContent.about_me?.full_name) {
        fullName = sanitize(previewContent.about_me.full_name);
      }
    }

    // Get month-year
    const date = new Date();
    const monthYear = date.toLocaleDateString('en-US', {
      month: 'short',
      year: 'numeric',
    });

    // Build filename parts
    const parts: string[] = [];

    // Check if we have job context (company or job title)
    const hasJobContext = !!(cvMetadata.company_name || cvMetadata.job_title);

    if (hasJobContext) {
      // If CV is for a specific job, use: FullName_Company_JobTitle format
      if (fullName) {
        parts.push(fullName);
      }
      if (cvMetadata.company_name) {
        parts.push(sanitize(cvMetadata.company_name));
      }
      if (cvMetadata.job_title) {
        parts.push(sanitize(cvMetadata.job_title));
      }
    } else {
      // If CV is NOT for a specific job, use the CV name as the primary identifier
      if (cvMetadata.cv_name) {
        parts.push(sanitize(cvMetadata.cv_name));
      } else if (fullName) {
        // Fallback to full name if no CV name
        parts.push(fullName);
      }
    }

    // Add month-year
    parts.push(monthYear.replace(/\s+/g, '_'));

    // Fallback to generic name if still empty
    if (parts.length === 1) {
      // Only has month-year
      parts.unshift('Resume');
    }

    // Add short CV ID (first 8 chars) to ensure uniqueness
    const shortId = cvMetadata.id.substring(0, 8);
    parts.push(shortId);

    return `${parts.join('_')}.pdf`;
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
        mergedStyles: StyleVariables;
        composedCss: string;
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
              id: true,
              style_variables: true,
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
          ?.style_variables as unknown as StyleVariables) ||
        ({} as StyleVariables);

      // Get style overrides from CV
      const styleOverrides =
        (cvWithTemplate.style_overrides as unknown as StyleVariables) ||
        ({} as StyleVariables);

      // Merge base template styles with CV-specific overrides
      const mergedStyles = merge({}, baseStyles, styleOverrides);

      // Get composed CSS from template (includes all layers); the CSS needs
      // no scene pictures
      const composed = await this.templatesService.composeTemplate(
        cvWithTemplate.template.id,
        { scenes: false },
      );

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
        composedCss: composed.css,
        sectionVisibility,
      });
    } catch (error) {
      // A template over the size limit says so (422)
      if (error instanceof UnprocessableEntityException) {
        return failure(error);
      }
      this.logger.error(
        `Error getting merged styles for CV ID ${cvId}: ${
          (error as Error).message
        }`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while getting merged styles for CV ID ${cvId}.`,
        ),
      );
    }
  }

  /**
   * The template composed for one CV. Its scene pictures are drawn from the
   * template's variables with the CV's style_overrides merged on top, as the
   * PDF's CSS is, so the picture matches the CV's colors.
   */
  private async composeForCv(
    templateId: string,
    styleOverrides: unknown,
  ): Promise<ComposedTemplate> {
    const overrides = styleOverrides as StyleVariables | null;
    if (!overrides || Object.keys(overrides).length === 0) {
      return this.templatesService.composeTemplate(templateId);
    }
    // The template's own variables come with the composition, without pictures
    const base = await this.templatesService.composeTemplate(templateId, {
      scenes: false,
    });
    return this.templatesService.composeTemplate(templateId, {
      variables: merge({}, base.variables, overrides),
    });
  }

  async listCvsForUser(
    auth0_user_id: string,
    page: number,
    limit: number,
  ): Promise<PaginatedCvMetadataListDto> {
    // As GET /templates does: a page below 1 would be a negative skip and a
    // limit of 0 an infinite page count
    page = Math.max(page, 1);
    limit = Math.min(Math.max(limit, 1), 100);
    this.logger.log(`Listing CVs, page ${page}, limit ${limit}`);

    const skip = (page - 1) * limit;
    const take = limit;

    const [cvs, total] = await this.prisma.$transaction([
      this.prisma.cvMetadata.findMany({
        where: { auth0_user_id },
        skip,
        take,
        orderBy: { updated_at: 'desc' },
        select: {
          id: true,
          auth0_user_id: true,
          cv_name: true,
          chat_session_id: true,
          status: true,
          template_id: true,
          job_description: true,
          job_title: true,
          company_name: true,
          job_post_url: true,
          preview_content: true,
          pdf_storage_location_key: true,
          is_favorite: true,
          style_overrides: true,
          section_visibility: true,
          section_metadata: true,
          error_message: true,
          version: true,
          notes: true,
          thumbnail_storage_location_key: true,
          tags: true,
          last_downloaded_at: true,
          application_count: true,
          seniority: true,
          role_category: true,
          created_at: true,
          updated_at: true,
        },
      }),
      this.prisma.cvMetadata.count({ where: { auth0_user_id } }),
    ]);

    // Generate thumbnail URLs for all CVs in parallel
    const cvsWithThumbnails = await Promise.all(
      cvs.map(async (cv) => {
        let thumbnailUrl: string | null = null;
        const ownKey =
          cv.thumbnail_storage_location_key &&
          this.isOwnThumbnailKey(
            auth0_user_id,
            cv.id,
            cv.thumbnail_storage_location_key,
          )
            ? cv.thumbnail_storage_location_key
            : null;

        // CVs with content and no thumbnail (a timer lost to a restart), an
        // old JPEG one, one older than their last update or a key that is not
        // theirs get one generated, in the list's order (most recently
        // updated first).
        if (
          (!ownKey || needsCvThumbnail(ownKey, cv.updated_at)) &&
          hasCvContent(cv.preview_content)
        ) {
          this.thumbnailDebounceService.ensureCvThumbnail(auth0_user_id, cv.id);
        }

        if (ownKey) {
          try {
            thumbnailUrl = await this.storageService.getCacheableUrl(ownKey);
          } catch (error) {
            this.logger.warn(
              `Failed to generate thumbnail URL for CV ${cv.id}: ${(error as Error).message}`,
            );
            // Continue without thumbnail URL rather than failing the entire request
          }
        }

        // The content was read only for the check above: no list consumer
        // uses it, and it is most of the response
        const listed: Omit<typeof cv, 'preview_content'> &
          Partial<Pick<typeof cv, 'preview_content'>> = { ...cv };
        delete listed.preview_content;
        return {
          ...listed,
          // A key that is not the CV's own file is not shown (the client would ask to sign it)
          thumbnail_storage_location_key: ownKey,
          thumbnailUrl,
        };
      }),
    );

    return {
      data: cvsWithThumbnails,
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
    this.logger.log(`Listing CV identifiers`);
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
        `Error listing CV identifiers for user ${auth0_user_id}: ${
          (error as Error).message
        }`,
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
        `Error fetching CV metadata for ID ${cvId}: ${
          (error as Error).message
        }`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while fetching CV metadata for ID ${cvId}.`,
        ),
      );
    }
  }

  /**
   * Check if a CV exists for the given user
   * @param auth0_user_id - The user's Auth0 ID
   * @param cvId - The CV ID to check
   * @returns True if the CV exists, false otherwise
   */
  async cvExists(auth0_user_id: string, cvId: string): Promise<boolean> {
    try {
      const cv = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id },
        select: { id: true },
      });
      return cv !== null;
    } catch (error) {
      this.logger.error(
        `Error checking CV existence for ID ${cvId}: ${
          (error as Error).message
        }`,
        (error as Error).stack,
      );
      return false;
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
              style_variables: true,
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

      const posting_id = await this.postingIdForCv(auth0_user_id, cvId).catch(
        (error: Error) => {
          // LoggerService.warn takes no trace, so the stack rides in the object
          this.logger.warn({
            message: `Could not resolve the posting for CV ${cvId}: ${error.message}`,
            stack: error.stack,
          });
          return null;
        },
      );
      return success({
        ...cvWithTemplate,
        posting_id,
      } as unknown as CvWithTemplateDto);
    } catch (error) {
      this.logger.error(
        `Error fetching CV with template for ID ${cvId}: ${
          (error as Error).message
        }`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while fetching CV with template for ID ${cvId}.`,
        ),
      );
    }
  }

  /**
   * The Jobs posting a CV was made for: the latest posting a tailor wrote onto
   * it (`UserJobState.tailored_cv_id`), else the posting its applications were
   * made from when they name just one. Null when neither does.
   */
  /**
   * The job fields of a posting, for a CV made for it: the description the
   * user pasted for the job first, as tailoring uses it. Null when there is
   * no such posting.
   */
  async jobFieldsForPosting(
    auth0_user_id: string,
    postingId: string,
  ): Promise<{
    job_title: string;
    company_name: string;
    job_description: string;
    job_post_url?: string;
  } | null> {
    const posting = await this.prisma.jobPosting.findUnique({
      where: { id: postingId },
      select: {
        title: true,
        company: true,
        description: true,
        url: true,
        source: true,
      },
    });
    if (!posting) return null;
    const state = await this.prisma.userJobState.findUnique({
      where: {
        auth0_user_id_posting_id: { auth0_user_id, posting_id: postingId },
      },
      select: { custom_description: true },
    });
    // A posting another user pasted is private to them: not found here either
    if (posting.source === MANUAL_POSTING_SOURCE && !state) return null;
    return {
      job_title: posting.title,
      company_name: posting.company,
      job_description: state?.custom_description?.trim() || posting.description,
      job_post_url: posting.url || undefined,
    };
  }

  async postingIdForCv(
    auth0_user_id: string,
    cvId: string,
  ): Promise<string | null> {
    const tailored = await this.prisma.userJobState.findFirst({
      where: { auth0_user_id, tailored_cv_id: cvId },
      orderBy: { updated_at: 'desc' },
      select: { posting_id: true },
    });
    if (tailored) return tailored.posting_id;
    const applications = await this.prisma.cvApplication.findMany({
      where: { auth0_user_id, cv_metadata_id: cvId, posting_id: { not: null } },
      distinct: ['posting_id'],
      select: { posting_id: true },
      take: 2,
    });
    return applications.length === 1 ? applications[0].posting_id : null;
  }

  private changedDuringExport(): ConflictException {
    return new ConflictException({
      message: 'This CV changed while it was being exported. Try again.',
      code: 'CV_CHANGED_DURING_EXPORT',
    });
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

      // Get composed template (layout + sections), its pictures drawn from
      // the template's variables with this CV's style overrides on top
      const composed = await this.composeForCv(
        cvMetadata.template_id,
        cvMetadata.style_overrides,
      );

      // Get base CSS (without variables or A4 constraints) for PDF generation
      const baseCss = await this.templatesService.getBaseCss(
        cvMetadata.template_id,
      );

      // A CV without a photo of its own prints the profile photo; the export
      // takes it as its own below, so a later profile change cannot move it
      const profilePhoto = cvMetadata.photo_storage_key
        ? null
        : await this.userPhotoService.profileColumns(auth0_user_id);

      // A failed photo read throws to the catch below: the export must not
      // print the placeholder in place of the user's photo
      const compileResult = await this.compileWithUserPhoto(
        auth0_user_id,
        cvId,
        composed.html,
        {
          ...(cvMetadata.preview_content as object),
          section_visibility: cvMetadata.section_visibility,
          section_order: cvMetadata.section_order,
          section_metadata: cvMetadata.section_metadata,
        },
        composed.has_photo_spot,
      );
      if (!compileResult.success) {
        return failure(compileResult.error);
      }
      const finalHtml = compileResult.data.html;
      // Asks the rendered output, so a hidden section or a stale column
      // cannot give a wrong answer
      if (finalHtml.includes(PLACEHOLDER_PHOTO)) {
        return failure(
          new ConflictException({
            message:
              'This template has a photo spot. Add a photo before exporting.',
            code: 'PHOTO_REQUIRED',
          }),
        );
      }

      // The CV holds the profile photo from here, so a profile change during
      // the render cannot delete the file this PDF prints. The pin keeps
      // updated_at, and misses when the CV or the profile photo changed since
      // they were read.
      const pinned =
        compileResult.data.usesPhoto && profilePhoto ? profilePhoto : null;
      if (pinned) {
        const pin = await this.prisma.cvMetadata.updateMany({
          where: {
            id: cvId,
            auth0_user_id,
            updated_at: cvMetadata.updated_at,
            photo_storage_key: null,
            app_user: { photo_storage_key: pinned.photo_storage_key },
          },
          data: { ...pinned, updated_at: cvMetadata.updated_at },
        });
        if (pin.count === 0) {
          return failure(this.changedDuringExport());
        }
      }

      // Merge base template styles with CV-specific overrides
      const baseStyles = composed.variables;
      const styleOverrides =
        (cvMetadata.style_overrides as unknown as StyleVariables) ||
        ({} as StyleVariables);
      const mergedStyles = merge({}, baseStyles, styleOverrides);

      let styleVariables: StyleVariables | undefined = undefined;
      if (this.styleGenerationService.isValidStyleVariables(mergedStyles)) {
        styleVariables = mergedStyles;
      } else {
        this.logger.warn(
          `Template CSS styles for template ID ${cvMetadata.template_id} do not conform to StyleVariables interface. Using minimal default styles.`,
        );
        // Fallback to a minimal default StyleVariables object
        styleVariables = {
          typography: {
            font_family: 'sans-serif',
            font_sizes: {
              base: '10pt',
              heading1: '20pt',
              heading2: '14pt',
              heading3: '12pt',
              small: '9pt',
            },
            font_weights: {
              normal: '400',
              bold: '700',
              light: '300',
            },
            line_height: '1.5',
            letter_spacing: 'normal',
          },
          colors: {
            theme: {
              primary: '#000000',
              secondary: '#333333',
              accent: '#007bff',
            },
            text: {
              primary: '#000000',
              secondary: '#333333',
              disabled: '#999999',
            },
            backgrounds: {
              primary: '#ffffff',
              secondary: '#f0f0f0',
              paper: '#ffffff',
            },
            border: '#cccccc',
          },
          layout: {
            margins: { page: '1cm', section: '0.5rem', element: '0.2rem' },
            paddings: { page: '0', section: '0.5rem', element: '0.2rem' },
            spacing: {
              xs: '0.1rem',
              sm: '0.2rem',
              md: '0.5rem',
              lg: '1rem',
              xl: '2rem',
            },
            borders: {
              radius: '0.2rem',
              width: '1px',
            },
          },
        };
      }

      const pdfBuffer = await this.pdfGenerationService.generatePdf(
        finalHtml,
        styleVariables,
        baseCss,
      );

      // Generate human-friendly filename
      this.logger.log(
        `Generating filename for CV ${cvId}. CV Name: "${cvMetadata.cv_name}", Company: "${cvMetadata.company_name}", Job Title: "${cvMetadata.job_title}"`,
      );
      const pdfFileName = this.generateHumanFriendlyFilename(cvMetadata);
      this.logger.log(`Generated filename: ${pdfFileName}`);
      const sanitizedUserId = sanitizeUserIdForStorage(auth0_user_id);
      const filePath = `users/${sanitizedUserId}/cvs/${pdfFileName}`;

      const uploadResult = await this.storageService.upload(
        Buffer.from(pdfBuffer),
        filePath,
        'application/pdf',
      );

      // A photo change keeps updated_at, so the photo this render printed is
      // named too
      const printed = pinned ?? {
        photo_storage_key: cvMetadata.photo_storage_key,
        photo_focus:
          cvMetadata.photo_focus === null
            ? Prisma.DbNull
            : cvMetadata.photo_focus,
      };
      const previousPdf = cvMetadata.pdf_storage_location_key;
      const finalized = await this.prisma.cvMetadata.updateMany({
        where: {
          id: cvId,
          auth0_user_id,
          updated_at: cvMetadata.updated_at,
          photo_storage_key: printed.photo_storage_key,
          photo_focus: { equals: printed.photo_focus },
        },
        data: {
          pdf_storage_location_key: uploadResult.path,
          status: 'FINALIZED',
          // The export is not the user's own edit: the open editor keeps
          // saving against the revision it has.
          updated_at: cvMetadata.updated_at,
        },
      });
      if (finalized.count === 0) {
        // Changed during the render: this PDF may show a photo the CV no
        // longer has. It stays only while the row points to this very file;
        // a removed photo nulls the key and deletes the file, and this upload
        // has written the same name again.
        const current = await this.prisma.cvMetadata.findUnique({
          where: { id: cvId },
          select: { pdf_storage_location_key: true },
        });
        if (current?.pdf_storage_location_key !== uploadResult.path) {
          try {
            await this.storageService.delete(uploadResult.path);
          } catch (deleteError) {
            this.logger.warn(
              `Could not delete the unused PDF of CV ${cvId} (key: ${uploadResult.path}): ${(deleteError as Error).message}`,
            );
          }
        }
        return failure(this.changedDuringExport());
      }

      // The name has the month in it: an export of another month leaves the
      // older file with no row pointing to it
      if (previousPdf && previousPdf !== uploadResult.path) {
        try {
          await this.storageService.delete(previousPdf);
        } catch (deleteError) {
          this.logger.warn(
            `Could not delete the previous PDF of CV ${cvId} (key: ${previousPdf}): ${(deleteError as Error).message}`,
          );
        }
      }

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

  async getCvThumbnailSignedUrl(
    auth0_user_id: string,
    cvId: string,
  ): Promise<string> {
    this.logger.log(
      `Getting thumbnail signed URL for CV ${cvId} for user ${auth0_user_id}`,
    );

    const cvMetadataResult = await this.getCvMetadataById(auth0_user_id, cvId);
    if (!cvMetadataResult.success) {
      throw cvMetadataResult.error;
    }
    const cvMetadata = cvMetadataResult.data;

    if (
      !cvMetadata.thumbnail_storage_location_key ||
      !this.isOwnThumbnailKey(
        auth0_user_id,
        cvId,
        cvMetadata.thumbnail_storage_location_key,
      )
    ) {
      throw new NotFoundException(`CV ${cvId} does not have a thumbnail`);
    }

    // The same URL all hour, so the browser caches the image
    return await this.storageService.getCacheableUrl(
      cvMetadata.thumbnail_storage_location_key,
    );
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
        `Error getting CV download URL for CV ID ${cvId}: ${
          (error as Error).message
        }`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `An unexpected error occurred while getting download URL for CV ID ${cvId}.`,
        ),
      );
    }
  }

  /**
   * `cvMetadata.update`, refusing with a 409 when the client named a revision
   * (`expected`) that is not the CV's current one. The write itself is
   * conditional on the revision just read, so a save landing between that read
   * and this write is refused too. Without `expected` it is a plain update.
   */
  private async updateGuardedByRevision(
    auth0_user_id: string,
    cvId: string,
    current: Date,
    expected: string | undefined,
    data: Prisma.CvMetadataUncheckedUpdateInput | Prisma.CvMetadataUpdateInput,
  ): Promise<CvMetadata> {
    if (!expected) {
      return this.prisma.cvMetadata.update({
        where: { id: cvId, auth0_user_id },
        data,
      });
    }
    if (isStaleRevision(current, expected)) {
      throw new CvChangedElsewhereException();
    }
    try {
      return await this.prisma.cvMetadata.update({
        where: { id: cvId, auth0_user_id, updated_at: current },
        data,
      });
    } catch (error) {
      if (isRecordNotFound(error)) throw new CvChangedElsewhereException();
      throw error;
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

      // The template the CV already has is not checked again
      if (
        updateDto.template_id &&
        updateDto.template_id !== existingCv.template_id
      ) {
        await this.templatesService.assertCanUseTemplate(
          updateDto.template_id,
          auth0_user_id,
        );
      }

      // A favorite toggle alone is not an edit of the CV: it keeps updated_at,
      // so an open editor does not lock and the CV does not jump up the
      // gallery. The write is then guarded by the revision it read.
      const favoriteOnly =
        updateDto.is_favorite !== undefined &&
        !updateDto.cv_name &&
        !updateDto.template_id;
      const updatedCv = await this.updateGuardedByRevision(
        auth0_user_id,
        cvId,
        existingCv.updated_at,
        updateDto.expected_updated_at ??
          (favoriteOnly ? existingCv.updated_at.toISOString() : undefined),
        {
          ...(updateDto.cv_name && { cv_name: updateDto.cv_name }),
          ...(updateDto.is_favorite !== undefined && {
            is_favorite: updateDto.is_favorite,
          }),
          ...(updateDto.template_id && { template_id: updateDto.template_id }),
          ...(favoriteOnly && { updated_at: existingCv.updated_at }),
        },
      );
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

  /**
   * Writes the given fields. A `job_title` sets `seniority` from it too.
   * `role_category` is not part of the request DTO: only Tailor CV passes
   * it, so a manual title edit keeps the role.
   */
  async patchCvMetadata(
    auth0_user_id: string,
    cvId: string,
    updateDto: Partial<UpdateCvMetadataDto> & {
      role_category?: RoleCategory | null;
    },
  ): Promise<Result<CvMetadata, HttpException>> {
    this.logger.log(
      `Patching CV metadata for ID: ${cvId} for user ${auth0_user_id}`,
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

      // The template the CV already has is not checked again
      if (
        updateDto.template_id &&
        updateDto.template_id !== existingCv.template_id
      ) {
        await this.templatesService.assertCanUseTemplate(
          updateDto.template_id,
          auth0_user_id,
        );
      }

      // Build update data object with only provided fields
      const dataToUpdate: Prisma.CvMetadataUpdateInput = {};

      if (updateDto.cv_name !== undefined) {
        dataToUpdate.cv_name = updateDto.cv_name;
      }
      if (updateDto.is_favorite !== undefined) {
        dataToUpdate.is_favorite = updateDto.is_favorite;
      }
      if (updateDto.template_id !== undefined) {
        dataToUpdate.template = {
          connect: { id: updateDto.template_id },
        };
      }
      if (updateDto.version !== undefined) {
        dataToUpdate.version = updateDto.version;
      }
      if (updateDto.notes !== undefined) {
        dataToUpdate.notes = updateDto.notes;
      }
      if (updateDto.tags !== undefined) {
        dataToUpdate.tags = updateDto.tags;
      }
      if (updateDto.job_description !== undefined) {
        dataToUpdate.job_description = updateDto.job_description;
      }
      if (updateDto.job_title !== undefined) {
        dataToUpdate.job_title = updateDto.job_title;
        dataToUpdate.seniority = cvSeniority(updateDto.job_title);
      }
      if (updateDto.role_category !== undefined) {
        dataToUpdate.role_category = updateDto.role_category;
      }
      if (updateDto.company_name !== undefined) {
        dataToUpdate.company_name = updateDto.company_name;
      }
      if (updateDto.job_post_url !== undefined) {
        dataToUpdate.job_post_url = updateDto.job_post_url;
      }
      if (updateDto.style_overrides !== undefined) {
        dataToUpdate.style_overrides =
          updateDto.style_overrides as Prisma.JsonObject;
        dataToUpdate.status = 'DRAFT'; // Reset to DRAFT when style changes
      }
      if (updateDto.section_visibility !== undefined) {
        dataToUpdate.section_visibility =
          updateDto.section_visibility as Prisma.JsonObject;
        dataToUpdate.status = 'DRAFT'; // Reset to DRAFT when section visibility changes
      }
      if (updateDto.last_downloaded_at !== undefined) {
        dataToUpdate.last_downloaded_at =
          typeof updateDto.last_downloaded_at === 'string'
            ? new Date(updateDto.last_downloaded_at)
            : updateDto.last_downloaded_at;
      }

      const updatedCv = await this.updateGuardedByRevision(
        auth0_user_id,
        cvId,
        existingCv.updated_at,
        updateDto.expected_updated_at,
        dataToUpdate,
      );
      return success(updatedCv);
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error patching CV metadata for ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `Could not patch CV metadata for CV ID ${cvId}.`,
        ),
      );
    }
  }

  async trackDownload(
    auth0_user_id: string,
    cvId: string,
  ): Promise<Result<void, HttpException>> {
    this.logger.log(
      `Tracking download for CV ID: ${cvId} for user ${auth0_user_id}`,
    );
    try {
      // A download is not a change to the CV, so its updated_at (the revision
      // an open editor saves against) stays. Raw SQL skips Prisma's @updatedAt.
      // Prisma binds a Date as timestamptz; the column holds UTC timestamps.
      const updated = await this.prisma.$executeRaw`
        UPDATE "user_content"."cv_metadata"
        SET "last_downloaded_at" =
          ${new Date()}::timestamptz AT TIME ZONE 'UTC'
        WHERE "id" = ${cvId} AND "auth0_user_id" = ${auth0_user_id}
      `;
      if (updated === 0) {
        return failure(
          new NotFoundException(`CV with ID ${cvId} not found for this user.`),
        );
      }

      this.logger.log(`Successfully tracked download for CV ID: ${cvId}`);
      return success(undefined);
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error tracking download for CV ${cvId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `Could not track download for CV ID ${cvId}.`,
        ),
      );
    }
  }

  async deleteCv(
    auth0_user_id: string,
    cvId: string,
  ): Promise<Result<void, HttpException>> {
    this.logger.log(`Deleting CV with ID: ${cvId}`);
    try {
      const cvMetadata = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id },
      });

      if (!cvMetadata) {
        return failure(
          new NotFoundException(`CV with ID ${cvId} not found for this user.`),
        );
      }

      // Delete PDF from storage if it exists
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
            storageErrorMessage += `: ${
              (storageError as Record<string, unknown>).message as string
            }`;
            storageErrorStack = (storageError as Record<string, unknown>)
              .stack as string | undefined;
          }
          this.logger.error(storageErrorMessage, storageErrorStack);
          // Log the storage error but proceed to delete metadata.
          // The overall operation is still considered successful if DB delete succeeds.
        }
      }

      // No thumbnail generation for a CV about to go
      this.thumbnailDebounceService.cancelPendingGeneration(cvId);

      // Delete its thumbnail file, if it has one of its own (a failure is only logged)
      if (cvMetadata.thumbnail_storage_location_key) {
        await this.deleteThumbnailFile(
          auth0_user_id,
          cvId,
          cvMetadata.thumbnail_storage_location_key,
        );
      }

      await this.prisma.cvMetadata.delete({
        where: { id: cvId, auth0_user_id },
      });

      // The photo file goes with the last CV or profile that uses it
      await this.userPhotoService.releaseFile(
        auth0_user_id,
        cvMetadata.photo_storage_key,
      );

      this.logger.log(`Successfully deleted CV metadata for ID: ${cvId}`);
      return success(undefined); // void success
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025' // Deleted by another request meanwhile
      ) {
        return failure(
          new NotFoundException(`CV with ID ${cvId} not found for this user.`),
        );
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

  // New: Update CV customization (style_overrides, section_visibility, section_order) and optional template switch
  async updateCvCustomization(
    auth0_user_id: string,
    cvId: string,
    customization: {
      style_overrides?: Record<string, unknown>;
      section_visibility?: Record<string, boolean>;
      section_order?: string[];
      template_id?: string;
      /** The `updated_at` the client last saw; a different one is a 409. */
      expected_updated_at?: string;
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
            select: { style_variables: true },
          },
        },
      });

      if (!existingCv) {
        return failure(
          new NotFoundException(`CV with ID ${cvId} not found for this user.`),
        );
      }

      // The frontend always sends the whole style_overrides object, so it
      // replaces the stored one (a merge could never remove a key or reset to
      // the template). A template change likewise uses only the incoming
      // overrides, so old customizations never apply to the new template.
      const templateChanging =
        !!customization.template_id &&
        customization.template_id !== existingCv.template_id;

      // Validate template switch if provided
      if (customization.template_id && templateChanging) {
        await this.templatesService.assertCanUseTemplate(
          customization.template_id,
          auth0_user_id,
        );
      }

      const dataToUpdate: Prisma.CvMetadataUpdateInput = {
        updated_at: new Date(),
        status: 'DRAFT', // Reset to DRAFT when customizations change
      };

      if (customization.template_id) {
        dataToUpdate.template = {
          connect: { id: customization.template_id },
        };
      }
      if (customization.section_visibility) {
        dataToUpdate.section_visibility = customization.section_visibility;
      }
      if (customization.section_order) {
        dataToUpdate.section_order = customization.section_order;
      }
      if (customization.style_overrides) {
        dataToUpdate.style_overrides =
          customization.style_overrides as unknown as Prisma.JsonObject;
      } else if (templateChanging) {
        dataToUpdate.style_overrides = {};
      }

      const updatedCv = await this.updateGuardedByRevision(
        auth0_user_id,
        cvId,
        existingCv.updated_at,
        customization.expected_updated_at,
        dataToUpdate,
      );

      // Trigger debounced thumbnail generation after user manual style changes
      this.thumbnailDebounceService.scheduleCvThumbnailGeneration(
        auth0_user_id,
        cvId,
      );

      return success(updatedCv);
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error updating CV customization for ${cvId}: ${
          (error as Error).message
        }`,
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
      for (let attempt = 1; attempt <= CV_STATUS_WRITE_ATTEMPTS; attempt++) {
        // Ensure the CV exists and belongs to the user before updating
        const existingCv = await this.prisma.cvMetadata.findFirst({
          where: { id: cvId, auth0_user_id },
        });

        if (!existingCv) {
          return failure(
            new NotFoundException(
              `CV with ID ${cvId} not found for this user.`,
            ),
          );
        }

        // An archive keeps the status it replaces, for restore to put back;
        // leaving ARCHIVED clears it.
        // updated_at stays: an archive is not the user's own edit, and a
        // bumped value would lock the open editor on its next autosave.
        const data: Prisma.CvMetadataUpdateManyMutationInput = {
          status,
          updated_at: existingCv.updated_at,
        };
        if (
          status === CvStatus.ARCHIVED &&
          existingCv.status !== CvStatus.ARCHIVED
        ) {
          data.status_before_archive = existingCv.status;
        } else if (
          status !== CvStatus.ARCHIVED &&
          existingCv.status === CvStatus.ARCHIVED
        ) {
          data.status_before_archive = null;
        }

        // Written only while the status is still the one read, so a
        // concurrent change cannot leave a wrong status_before_archive.
        const { count } = await this.prisma.cvMetadata.updateMany({
          where: {
            id: cvId,
            auth0_user_id,
            status: existingCv.status,
            updated_at: existingCv.updated_at,
          },
          data,
        });
        if (count === 1) {
          const updatedCv = await this.prisma.cvMetadata.findUnique({
            where: { id: cvId },
          });
          if (!updatedCv) {
            return failure(
              new NotFoundException(
                `CV with ID ${cvId} not found for this user.`,
              ),
            );
          }
          return success(updatedCv);
        }
        this.logger.warn(
          `Status of CV ${cvId} changed during the update, attempt ${attempt}/${CV_STATUS_WRITE_ATTEMPTS}`,
        );
      }
      return failure(
        new ConflictException(
          'The CV status changed during the update. Please retry.',
        ),
      );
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
    this.logger.log(`Duplicating CV ID: ${cvId}`);
    try {
      const originalCv = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id },
      });

      if (!originalCv) {
        return failure(
          new NotFoundException(`CV with ID ${cvId} not found for this user.`),
        );
      }

      // The photo is read again under the user's photo lock, so a key dropped
      // since the read above is copied as dropped
      const newCv = await this.userPhotoService.withPhotoLock(
        auth0_user_id,
        async (tx) => {
          const photo = await tx.cvMetadata.findUnique({
            where: { id: cvId, auth0_user_id },
            select: { photo_storage_key: true, photo_focus: true },
          });
          return tx.cvMetadata.create({
            data: {
              auth0_user_id,
              template_id: originalCv.template_id,
              cv_name: `${originalCv.cv_name || 'Untitled CV'} (Copy)`,
              status: 'DRAFT',
              preview_content:
                originalCv.preview_content === null
                  ? Prisma.JsonNull
                  : originalCv.preview_content,
              job_description: originalCv.job_description,
              job_title: originalCv.job_title,
              seniority: originalCv.seniority,
              role_category: originalCv.role_category,
              company_name: originalCv.company_name,
              job_post_url: originalCv.job_post_url,
              is_favorite: false, // Duplicates are not favorited by default
              style_overrides:
                originalCv.style_overrides === null
                  ? Prisma.JsonNull
                  : originalCv.style_overrides,
              section_visibility:
                originalCv.section_visibility === null
                  ? Prisma.JsonNull
                  : originalCv.section_visibility,
              section_order:
                originalCv.section_order === null
                  ? Prisma.JsonNull
                  : originalCv.section_order,
              section_metadata:
                originalCv.section_metadata === null
                  ? Prisma.JsonNull
                  : originalCv.section_metadata,
              photo_storage_key: photo?.photo_storage_key ?? null,
              photo_focus:
                !photo || photo.photo_focus === null
                  ? Prisma.DbNull
                  : photo.photo_focus,
            },
          });
        },
      );

      this.logger.log(
        `Created new CV with ID: ${newCv.id} as a duplicate of ${cvId}`,
      );

      // Copy thumbnail if original has one of its own
      if (
        originalCv.thumbnail_storage_location_key &&
        this.isOwnThumbnailKey(
          auth0_user_id,
          cvId,
          originalCv.thumbnail_storage_location_key,
        )
      ) {
        this.logger.log(
          `Original CV has a thumbnail. Copying it for new CV ${newCv.id}`,
        );
        try {
          const sourcePath = this.storageService.getPathFromUrl(
            originalCv.thumbnail_storage_location_key,
          );
          const sanitizedUserId = sanitizeUserIdForStorage(auth0_user_id);
          // Same format as the source (an old .jpg is replaced when the gallery lists it)
          const destinationPath = cvThumbnailPath(
            sanitizedUserId,
            newCv.id,
            sourcePath.endsWith('.jpg') ? '.jpg' : undefined,
          );

          const copyResult = await this.storageService.copy(
            sourcePath,
            destinationPath,
          );

          // Update the new CV with the copied thumbnail's URL
          await this.prisma.cvMetadata.update({
            where: { id: newCv.id },
            data: { thumbnail_storage_location_key: copyResult.url },
          });

          this.logger.log(
            `Successfully copied thumbnail and updated new CV ${newCv.id}`,
          );
        } catch (copyError) {
          // Log the error but don't fail the whole duplication process
          this.logger.error(
            `Failed to copy thumbnail for new CV ${newCv.id}: ${copyError instanceof Error ? copyError.message : 'Unknown error'}`,
          );
        }
      }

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

  /**
   * Generate and store CV thumbnail
   * Public method that can be called by ThumbnailDebounceService
   */
  /**
   * Renders and saves a CV's thumbnail. With `onlyIfNeeded` (the CV list's
   * repair) it does nothing, and returns null, when the CV has a current
   * thumbnail by now (another instance made it) or nothing to show.
   */
  async generateCvThumbnail(
    auth0_user_id: string,
    cvId: string,
    options: { onlyIfNeeded?: boolean } = {},
  ): Promise<Result<string | null, HttpException>> {
    this.logger.log(`Generating thumbnail for CV ${cvId}`);

    try {
      // Fetch CV with template
      const cvWithTemplate = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id },
        include: {
          template: {
            select: {
              id: true,
              style_variables: true,
            },
          },
        },
      });

      if (!cvWithTemplate || !cvWithTemplate.template) {
        return failure(
          new NotFoundException(
            `CV with ID ${cvId} or its template not found.`,
          ),
        );
      }

      const previousKey = cvWithTemplate.thumbnail_storage_location_key;
      // The photo this render starts from, to drop it if that changes
      const profile = await this.prisma.appUser.findUnique({
        where: { auth0_user_id },
        select: { photo_storage_key: true, photo_focus: true },
      });
      const photoAtStart = {
        cv: {
          key: cvWithTemplate.photo_storage_key,
          focus: cvWithTemplate.photo_focus,
        },
        profile: {
          key: profile?.photo_storage_key ?? null,
          focus: profile?.photo_focus ?? null,
        },
      };
      if (
        options.onlyIfNeeded &&
        (!this.needsThumbnail(
          auth0_user_id,
          cvId,
          previousKey,
          cvWithTemplate.updated_at,
        ) ||
          !hasCvContent(cvWithTemplate.preview_content))
      ) {
        return success(null);
      }

      // Get composed template (layout + sections), its pictures drawn from
      // the template's variables with this CV's style overrides on top
      const composed = await this.composeForCv(
        cvWithTemplate.template.id,
        cvWithTemplate.style_overrides,
      );

      // Compile HTML with CV data; a failed photo read fails the generation
      const compileResult = await this.compileWithUserPhoto(
        auth0_user_id,
        cvId,
        composed.html,
        {
          ...(cvWithTemplate.preview_content as object),
          section_visibility: cvWithTemplate.section_visibility,
          section_order: cvWithTemplate.section_order,
          section_metadata: cvWithTemplate.section_metadata,
        },
        composed.has_photo_spot,
      );

      if (!compileResult.success) {
        return failure(compileResult.error);
      }

      const compiledHtml = compileResult.data.html;

      // Merge base template styles with CV-specific overrides
      const baseStyles = composed.variables;
      const styleOverrides =
        (cvWithTemplate.style_overrides as unknown as StyleVariables) ||
        ({} as StyleVariables);
      const mergedStyles = merge({}, baseStyles, styleOverrides);

      // A gallery-tile-sized WebP: sharp at tile size, a few KB
      const thumbnailBuffer =
        await this.thumbnailGenerationService.generateThumbnail(
          compiledHtml,
          mergedStyles,
          composed.css,
          {
            width: CV_THUMBNAIL_WIDTH,
            height: CV_THUMBNAIL_HEIGHT,
            format: 'webp',
            quality: CV_THUMBNAIL_WEBP_QUALITY,
          },
        );

      this.logger.log(`Generated thumbnail image for CV ${cvId}`);

      // A new path per generation (sanitized user ID for filesystem compatibility)
      const sanitizedUserId = sanitizeUserIdForStorage(auth0_user_id);
      const storagePath = cvThumbnailPath(sanitizedUserId, cvId);

      // Upload to storage
      const uploadResult = await this.storageService.upload(
        thumbnailBuffer,
        storagePath,
        CV_THUMBNAIL_CONTENT_TYPE,
        { cacheControl: CV_THUMBNAIL_CACHE_CONTROL },
      );

      this.logger.log(
        `Uploaded thumbnail for CV ${cvId} to ${uploadResult.path}`,
      );

      // Without touching updated_at (a new thumbnail is not a change to the
      // CV), and only over the key and photo read above
      const saved = await saveCvThumbnailKey(
        this.prisma,
        auth0_user_id,
        cvId,
        uploadResult.url,
        previousKey,
        photoAtStart,
      );
      if (saved !== 'saved') {
        // Deleted meanwhile, its photo changed, or another render saved first: drop this file
        await this.deleteThumbnailFile(auth0_user_id, cvId, uploadResult.url);
        return saved === 'missing'
          ? failure(new NotFoundException(`CV with ID ${cvId} not found.`))
          : success(null);
      }

      this.logger.log(`Successfully updated CV ${cvId} with thumbnail URL`);

      // The previous thumbnail file is no longer referenced
      if (previousKey && previousKey !== uploadResult.url) {
        await this.deleteThumbnailFile(auth0_user_id, cvId, previousKey);
      }

      return success(uploadResult.url);
    } catch (error) {
      if (error instanceof HttpException) {
        return failure(error);
      }
      this.logger.error(
        `Error generating thumbnail for CV ${cvId}: ${
          (error as Error).message
        }`,
        (error as Error).stack,
      );
      return failure(
        new InternalServerErrorException(
          `Could not generate thumbnail for CV ${cvId}.`,
        ),
      );
    }
  }

  /** True when a stored key is one of this CV's own thumbnail files (see isOwnCvThumbnailPath). */
  private isOwnThumbnailKey(
    auth0UserId: string,
    cvId: string,
    storageKey: string,
  ): boolean {
    const sanitizedUserId = sanitizeUserIdForStorage(auth0UserId);
    // Cheap check first: the storage parses (and logs an error for) any other key.
    if (!storageKey.includes(`thumbnails/${sanitizedUserId}/cvs/cv-${cvId}`)) {
      return false;
    }
    try {
      return isOwnCvThumbnailPath(
        this.storageService.getPathFromUrl(storageKey),
        sanitizedUserId,
        cvId,
      );
    } catch {
      return false;
    }
  }

  /**
   * A CV needs a thumbnail when it has none, an old JPEG one, one older than
   * its last update (see needsCvThumbnail), or a key that is not its own.
   */
  private needsThumbnail(
    auth0UserId: string,
    cvId: string,
    storageKey: string | null,
    updatedAt: Date,
  ): boolean {
    return (
      !storageKey ||
      needsCvThumbnail(storageKey, updatedAt) ||
      !this.isOwnThumbnailKey(auth0UserId, cvId, storageKey)
    );
  }

  /**
   * Deletes one of this CV's own thumbnail files (any other key is left
   * alone); a failure is only logged (the weekly orphan cleanup finds it).
   */
  private async deleteThumbnailFile(
    auth0UserId: string,
    cvId: string,
    storageKey: string,
  ): Promise<void> {
    if (!this.isOwnThumbnailKey(auth0UserId, cvId, storageKey)) {
      this.logger.warn(
        `Not deleting thumbnail key of CV ${cvId}: not one of its thumbnail files`,
      );
      return;
    }
    try {
      await this.storageService.delete(
        this.storageService.getPathFromUrl(storageKey),
      );
    } catch (error) {
      this.logger.warn(
        `Could not delete thumbnail file of CV ${cvId}: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }
}
