import {
  Injectable,
  NotFoundException,
  BadRequestException,
  UnprocessableEntityException,
  ForbiddenException,
  Inject,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  DetailedTemplateDto,
  CreateTemplateInput,
  UpdateTemplateDto,
  PaginatedTemplatesDto,
  TemplateStyleDto,
} from './dto/template.dto';
import { TemplateStyle, Prisma } from '@prisma/client';
import { LoggerService } from '../logger/logger.service';
import { TemplateRepository } from './repositories/template.repository';
import { StyleGenerationService } from './style-generation.service';
import type { StyleVariables } from 'src/cv/style-generation.service';
import { ThumbnailGenerationService } from './thumbnail-generation.service';
import { HandlebarsService } from './handlebars.service';
import { summarizeCheck } from './template-check.util';
import { UserPhotoService, withPhoto } from './user-photo.service';
import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import type { StorageService } from '../storage/storage.service.interface';
import { STORAGE_SERVICE } from '../storage/storage.service.interface';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';
import { sanitizeUserIdForStorage } from '../common/utils/path-sanitization.utils';
import {
  TemplateCompositionService,
  ComposedTemplate,
} from './template-composition.service';
import { MAX_TEMPLATE_BYTES } from './template-safety';

/** A refusal that tells the author, before the structure check walks the value. */
function assertStyleVariablesSize(styleVariables: unknown): void {
  const size = Buffer.byteLength(JSON.stringify(styleVariables) ?? '');
  if (size > MAX_TEMPLATE_BYTES) {
    throw new BadRequestException(
      `The style variables are ${Math.ceil(size / 1024)} KB, over the ${MAX_TEMPLATE_BYTES / 1024} KB limit. Remove variables you do not use.`,
    );
  }
}

// Define a type that includes the style relations for templates
type TemplateWithRelations = Prisma.TemplateGetPayload<{
  include: {
    styleRelations: { include: { style: true } };
  };
}>;

// Define a base template type that can be extended
type BaseTemplate = Prisma.TemplateGetPayload<null>;

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly templateRepository: TemplateRepository,
    private readonly styleGenerationService: StyleGenerationService,
    private readonly logger: LoggerService,
    private readonly thumbnailGenerationService: ThumbnailGenerationService,
    private readonly handlebarsService: HandlebarsService,
    @Inject(STORAGE_SERVICE) private readonly storageService: StorageService,
    private readonly templateCompositionService: TemplateCompositionService,
    private readonly userPhotoService: UserPhotoService,
  ) {}

  async getTemplateById(templateId: string): Promise<DetailedTemplateDto> {
    this.logger.log(`Fetching template with ID: ${templateId}`);
    const template: TemplateWithRelations | null =
      await this.prisma.template.findUnique({
        where: { id: templateId },
        include: {
          styleRelations: {
            include: {
              style: true,
            },
          },
        },
      });

    if (!template) {
      this.logger.warn(`Template with ID "${templateId}" not found`);
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }

    this.logger.log(`Found template: ${template.name}`);
    return this.mapTemplateToDto(template);
  }

  /**
   * A template the user may read: their own, a public one, or one of their
   * CVs already uses (that last rule keeps old CVs working after a template
   * stops being shared; it is never a way to gain access, see
   * {@link assertCanUseTemplate}).
   */
  async assertCanReadTemplate(
    templateId: string,
    auth0_user_id: string,
  ): Promise<void> {
    await this.assertTemplateAccess(templateId, auth0_user_id, true);
  }

  /**
   * A template the user may put on a CV: their own or a public one. A CV that
   * already points at a template does not count, or pointing a CV at someone's
   * private template would give the user read access to it.
   */
  async assertCanUseTemplate(
    templateId: string,
    auth0_user_id: string,
  ): Promise<void> {
    await this.assertTemplateAccess(templateId, auth0_user_id, false);
  }

  async assertOwnsTemplate(
    templateId: string,
    auth0_user_id: string,
  ): Promise<void> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { auth0_user_id: true },
    });
    if (!template) {
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }
    if (template.auth0_user_id !== auth0_user_id) {
      throw new ForbiddenException('You can only change your own templates');
    }
  }

  private async assertTemplateAccess(
    templateId: string,
    auth0_user_id: string,
    allowViaOwnCv: boolean,
  ): Promise<void> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { auth0_user_id: true, is_public: true },
    });
    if (!template) {
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }
    if (template.is_public || template.auth0_user_id === auth0_user_id) {
      return;
    }
    if (allowViaOwnCv) {
      const cv = await this.prisma.cvMetadata.findFirst({
        where: { template_id: templateId, auth0_user_id },
        select: { id: true },
      });
      if (cv) return;
    }
    throw new ForbiddenException('Template not found or access denied');
  }

  /** The user's own templates and the public ones. */
  async getAvailableTemplates(
    auth0_user_id: string,
  ): Promise<DetailedTemplateDto[]> {
    this.logger.log('Fetching available templates');
    return this.findAllTemplates({
      OR: [{ auth0_user_id }, { is_public: true }],
    });
  }

  /** Every template of every user: for scripts that run outside a request. */
  async getAllTemplatesForScripts(): Promise<DetailedTemplateDto[]> {
    this.logger.log('Fetching all templates of all users');
    return this.findAllTemplates({});
  }

  private async findAllTemplates(
    where: Prisma.TemplateWhereInput,
  ): Promise<DetailedTemplateDto[]> {
    const templates: TemplateWithRelations[] =
      await this.prisma.template.findMany({
        where,
        orderBy: {
          name: 'asc',
        },
        include: {
          styleRelations: {
            include: {
              style: true,
            },
          },
        },
      });

    this.logger.log(`Found ${templates.length} templates`);
    return templates.map((template) => this.mapTemplateToDto(template));
  }

  // Enhanced template CRUD operations
  async createTemplate(
    auth0_user_id: string,
    createTemplateDto: CreateTemplateInput,
  ): Promise<DetailedTemplateDto> {
    this.logger.log(`Creating new template`);

    // Validate style variables
    assertStyleVariablesSize(createTemplateDto.style_variables);
    if (
      !this.styleGenerationService.isValidStyleVariables(
        createTemplateDto.style_variables,
      )
    ) {
      throw new BadRequestException('Invalid style variables structure');
    }

    // Check if template name is unique for this user
    const existingTemplate = await this.prisma.template.findFirst({
      where: {
        name: createTemplateDto.name,
        auth0_user_id,
      },
    });

    if (existingTemplate) {
      throw new BadRequestException('Template name must be unique');
    }

    // Validate styles if provided
    if (createTemplateDto.styleIds && createTemplateDto.styleIds.length > 0) {
      for (const styleId of createTemplateDto.styleIds) {
        const style =
          await this.templateRepository.findTemplateStyleById(styleId);
        if (!style) {
          throw new NotFoundException(`Style with ID ${styleId} not found`);
        }
      }
    }

    try {
      const template = await this.templateRepository.createTemplate(
        auth0_user_id,
        createTemplateDto,
      );
      this.logger.log(`Created template with ID: ${template.id}`);

      // Trigger thumbnail generation asynchronously (fire and forget)
      this.generateAndUploadThumbnail(template.id).catch((error) => {
        this.logger.error(
          `Async thumbnail generation failed for template ${template.id}: ${error instanceof Error ? error.message : 'Unknown error'}`,
        );
      });

      return this.mapTemplateToDto(template);
    } catch (error) {
      this.logger.error(`Error creating template: ${(error as Error).message}`);
      throw new BadRequestException('Failed to create template');
    }
  }

  async getTemplatesForUser(
    auth0_user_id: string,
    page: number = 1,
    limit: number = 10,
    isPublic?: boolean,
    styleIds?: string[],
  ): Promise<PaginatedTemplatesDto> {
    this.logger.log(
      `Fetching templates for user ${auth0_user_id}, page ${page}, limit ${limit}`,
    );

    try {
      const { templates, total } =
        await this.templateRepository.findTemplatesForUser(
          auth0_user_id,
          page,
          limit,
          isPublic,
          styleIds,
        );

      // Generate thumbnail URLs for all templates in parallel
      const templatesWithThumbnails = await Promise.all(
        templates.map(async (template) => {
          const dto = this.mapTemplateToDto(template);

          // A key that is not the template's own file is neither signed nor
          // passed on (the client would ask to sign it)
          if (
            template.preview_image_url &&
            !this.isOwnThumbnailKey(template, template.preview_image_url)
          ) {
            dto.preview_image_url = null;
          }

          // Generate thumbnail URL if available (templates use preview_image_url, not thumbnail_storage_location_key)
          if (dto.preview_image_url) {
            try {
              dto.thumbnailUrl = await this.storageService.getPublicUrl(
                dto.preview_image_url,
              );
              this.logger.debug(`Set thumbnailUrl for template ${template.id}`);
            } catch (error) {
              this.logger.warn(
                `Failed to generate thumbnail URL for template ${template.id}: ${(error as Error).message}`,
              );
              // Continue without thumbnail URL rather than failing the entire request
            }
          }

          return dto;
        }),
      );

      return {
        data: templatesWithThumbnails,
        total,
        limit,
        page,
        totalPages: Math.ceil(total / limit),
      };
    } catch (error) {
      this.logger.error(
        `Error fetching templates: ${(error as Error).message}`,
      );
      throw new BadRequestException('Failed to fetch templates');
    }
  }

  async updateTemplate(
    templateId: string,
    auth0_user_id: string,
    updateTemplateDto: UpdateTemplateDto,
  ): Promise<DetailedTemplateDto> {
    this.logger.log(
      `Updating template ${templateId} for user ${auth0_user_id}`,
    );

    // Validate style variables if provided
    if (updateTemplateDto.style_variables) {
      assertStyleVariablesSize(updateTemplateDto.style_variables);
      this.logger.debug(
        `Validating style variables for template ${templateId}: ${JSON.stringify(updateTemplateDto.style_variables, null, 2)}`,
      );

      if (
        !this.styleGenerationService.isValidStyleVariables(
          updateTemplateDto.style_variables,
        )
      ) {
        this.logger.error(
          `Style variables validation failed for template ${templateId}`,
        );
        this.logger.error(
          `Invalid structure: ${JSON.stringify(updateTemplateDto.style_variables, null, 2)}`,
        );
        throw new BadRequestException('Invalid style variables structure');
      }

      this.logger.debug(
        `Style variables validation passed for template ${templateId}`,
      );
    }

    // Check if template name is unique for this user (if name is being updated)
    if (updateTemplateDto.name) {
      const existingTemplate = await this.prisma.template.findFirst({
        where: {
          name: updateTemplateDto.name,
          auth0_user_id,
          NOT: { id: templateId },
        },
      });

      if (existingTemplate) {
        throw new BadRequestException('Template name must be unique');
      }
    }

    // Validate styles if provided
    if (updateTemplateDto.styleIds) {
      for (const styleId of updateTemplateDto.styleIds) {
        const style =
          await this.templateRepository.findTemplateStyleById(styleId);
        if (!style) {
          throw new NotFoundException(`Style with ID ${styleId} not found`);
        }
      }
    }

    try {
      const template = await this.templateRepository.updateTemplate(
        templateId,
        auth0_user_id,
        updateTemplateDto,
      );
      this.logger.log(`Updated template with ID: ${template.id}`);

      // Style variables are the only look a request can change
      if (updateTemplateDto.style_variables !== undefined) {
        // Trigger thumbnail regeneration asynchronously (fire and forget)
        this.generateAndUploadThumbnail(template.id).catch((error) => {
          this.logger.error(
            `Async thumbnail regeneration failed for template ${template.id}: ${error instanceof Error ? error.message : 'Unknown error'}`,
          );
        });
      }

      return this.mapTemplateToDto(template);
    } catch (error) {
      if (error instanceof Error && error.message.includes('access denied')) {
        throw new ForbiddenException('You can only update your own templates');
      }
      this.logger.error(`Error updating template: ${(error as Error).message}`);
      throw new BadRequestException('Failed to update template');
    }
  }

  async deleteTemplate(
    templateId: string,
    auth0_user_id: string,
  ): Promise<void> {
    this.logger.log(
      `Deleting template ${templateId} for user ${auth0_user_id}`,
    );

    try {
      // Fetch template to get thumbnail URL before deletion
      const template = await this.prisma.template.findUnique({
        where: { id: templateId },
        select: { id: true, auth0_user_id: true, preview_image_url: true },
      });

      // Delete template from database
      await this.templateRepository.deleteTemplate(templateId, auth0_user_id);
      this.logger.log(`Deleted template with ID: ${templateId}`);

      // A key that is not one of the template's own files is left alone
      const ownPreview =
        template?.preview_image_url &&
        this.isOwnThumbnailKey(template, template.preview_image_url);
      if (template?.preview_image_url && !ownPreview) {
        this.logger.warn(
          `Not deleting the preview of template ${templateId}: not one of its thumbnail files`,
        );
      }

      // Delete thumbnail from storage if it exists
      if (template?.preview_image_url && ownPreview) {
        try {
          const thumbnailPath = this.storageService.getPathFromUrl(
            template.preview_image_url,
          );
          await this.storageService.delete(thumbnailPath);
          this.logger.log(`Deleted thumbnail for template ${templateId}`);
        } catch (error) {
          // Log but don't fail the deletion - thumbnail might already be gone
          this.logger.warn(
            `Could not delete thumbnail for template ${templateId}: ${error instanceof Error ? error.message : 'Unknown error'}`,
          );
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('access denied')) {
        throw new ForbiddenException('You can only delete your own templates');
      }
      if (
        error instanceof Error &&
        error.message.includes('being used by CVs')
      ) {
        throw new BadRequestException(
          'Cannot delete template that is being used by CVs',
        );
      }
      this.logger.error(`Error deleting template: ${(error as Error).message}`);
      throw new BadRequestException('Failed to delete template');
    }
  }

  async duplicateTemplate(
    templateId: string,
    auth0_user_id: string,
    newName?: string,
  ): Promise<DetailedTemplateDto> {
    this.logger.log(
      `Duplicating template ${templateId} for user ${auth0_user_id}`,
    );

    try {
      // Find the original template first to get its details, including the thumbnail URL
      const originalTemplate = await this.prisma.template.findUnique({
        where: { id: templateId },
      });

      if (!originalTemplate) {
        throw new NotFoundException(`Template with ID ${templateId} not found`);
      }

      // Check for access rights before proceeding
      // Users can duplicate their own templates OR public templates
      const isOwner = originalTemplate.auth0_user_id === auth0_user_id;
      const isPublic = originalTemplate.is_public;

      if (!isOwner && !isPublic) {
        throw new ForbiddenException('Template not found or access denied');
      }

      const newTemplate = await this.templateRepository.duplicateTemplate(
        templateId,
        auth0_user_id,
        newName,
      );
      this.logger.log(`Duplicated template with new ID: ${newTemplate.id}`);

      // Now, handle the thumbnail copy: only of the original's own file
      if (
        originalTemplate.preview_image_url &&
        this.isOwnThumbnailKey(
          originalTemplate,
          originalTemplate.preview_image_url,
        )
      ) {
        this.logger.log(
          `Original template has a thumbnail. Copying it for new template ${newTemplate.id}`,
        );
        try {
          // Use consistent path construction logic
          const sourcePath = this.storageService.getPathFromUrl(
            originalTemplate.preview_image_url,
          );
          const destinationPath = this.getThumbnailPath(newTemplate);

          const copyResult = await this.storageService.copy(
            sourcePath,
            destinationPath,
          );

          // Update the new template with the copied thumbnail's URL
          await this.prisma.template.update({
            where: { id: newTemplate.id },
            data: { preview_image_url: copyResult.url },
          });

          this.logger.log(
            `Successfully copied thumbnail and updated new template ${newTemplate.id}`,
          );
        } catch (copyError) {
          // Log the error but don't fail the whole duplication process
          this.logger.error(
            `Failed to copy thumbnail for new template ${newTemplate.id}: ${copyError instanceof Error ? copyError.message : 'Unknown error'}`,
          );
        }
      }

      return this.mapTemplateToDto(newTemplate);
    } catch (error) {
      if (error instanceof Error && error.message.includes('access denied')) {
        throw new ForbiddenException('Template not found or access denied');
      }
      this.logger.error(
        `Error duplicating template: ${(error as Error).message}`,
      );
      throw new BadRequestException('Failed to duplicate template');
    }
  }

  // Template Style operations
  async getTemplateStyles(): Promise<TemplateStyleDto[]> {
    this.logger.log('Fetching all template styles');

    try {
      const styles = await this.templateRepository.findAllTemplateStyles();
      return styles.map((style) => this.mapStyleToDto(style));
    } catch (error) {
      this.logger.error(`Error fetching styles: ${(error as Error).message}`);
      throw new BadRequestException('Failed to fetch template styles');
    }
  }

  async getStylesByNames(styleNames: string[]): Promise<TemplateStyleDto[]> {
    this.logger.log(`Fetching styles by names: ${styleNames.join(', ')}`);

    if (!styleNames || styleNames.length === 0) {
      return [];
    }

    try {
      const styles = await this.prisma.templateStyle.findMany({
        where: {
          name: {
            in: styleNames,
            mode: 'insensitive', // Add this line for case-insensitive matching
          },
        },
      });
      return styles.map((style) => this.mapStyleToDto(style));
    } catch (error) {
      this.logger.error(
        `Error fetching styles by names: ${(error as Error).message}`,
      );
      throw new BadRequestException('Failed to fetch styles by names');
    }
  }

  async getTopStyles(limit: number): Promise<TemplateStyleDto[]> {
    this.logger.log(`Fetching top ${limit} template styles`);

    try {
      const styles = await this.templateRepository.findTopTemplateStyles(limit);
      return styles.map((style) => this.mapStyleToDto(style));
    } catch (error) {
      this.logger.error(
        `Error fetching top styles: ${(error as Error).message}`,
      );
      throw new BadRequestException('Failed to fetch top template styles');
    }
  }

  async setTemplateStyles(
    templateId: string,
    auth0_user_id: string,
    styleNames: string[],
  ): Promise<TemplateStyleDto[]> {
    this.logger.log(
      `Setting styles for template ${templateId}: ${(styleNames ?? []).join(', ')}`,
    );

    try {
      // The owner check comes first: clearing the styles is a write too
      const template = await this.prisma.template.findUnique({
        where: { id: templateId },
        select: { auth0_user_id: true, is_public: true },
      });

      if (!template) {
        throw new NotFoundException(`Template with ID ${templateId} not found`);
      }

      if (template.auth0_user_id !== auth0_user_id) {
        throw new ForbiddenException(
          'You can only modify styles for your own templates',
        );
      }

      // Prevent editing public templates
      if (template.is_public) {
        throw new ForbiddenException(
          'Cannot modify public templates. Please duplicate the template first to create your own editable copy.',
        );
      }

      if (!styleNames || styleNames.length === 0) {
        // Clear all styles if an empty array is provided
        await this.prisma.templateStyleRelation.deleteMany({
          where: { template_id: templateId },
        });
        this.logger.log(`Cleared all styles for template ${templateId}`);
        return [];
      }

      // Fetch style IDs from names
      const styles = await this.prisma.templateStyle.findMany({
        where: {
          name: {
            in: styleNames,
            mode: 'insensitive', // Add this line for case-insensitive matching
          },
        },
      });

      if (styles.length !== styleNames.length) {
        const foundNames = styles.map((s) => s.name);
        const missingNames = styleNames.filter((n) => !foundNames.includes(n));
        this.logger.warn(`Some styles not found: ${missingNames.join(', ')}`);
        throw new NotFoundException(
          `The following styles were not found: ${missingNames.join(', ')}`,
        );
      }

      // Delete existing style relations for this template
      await this.prisma.templateStyleRelation.deleteMany({
        where: { template_id: templateId },
      });

      // Create new style relations
      const styleIds = styles.map((s) => s.id);
      await this.prisma.templateStyleRelation.createMany({
        data: styleIds.map((styleId) => ({
          template_id: templateId,
          style_id: styleId,
        })),
      });

      this.logger.log(`Successfully set styles for template ${templateId}`);
      return styles.map((style) => this.mapStyleToDto(style));
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }
      this.logger.error(
        `Error setting template styles: ${(error as Error).message}`,
      );
      throw new BadRequestException('Failed to set template styles');
    }
  }

  async getTemplateStyleById(styleId: string): Promise<TemplateStyleDto> {
    this.logger.log(`Fetching style with ID: ${styleId}`);

    try {
      const style =
        await this.templateRepository.findTemplateStyleById(styleId);
      if (!style) {
        throw new NotFoundException(`Style with ID ${styleId} not found`);
      }
      return this.mapStyleToDto(style);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(`Error fetching style: ${(error as Error).message}`);
      throw new BadRequestException('Failed to fetch template style');
    }
  }

  async getThumbnailSignedUrl(templateId: string): Promise<string> {
    this.logger.log(`Getting thumbnail signed URL for template ${templateId}`);

    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { id: true, auth0_user_id: true, preview_image_url: true },
    });

    if (!template) {
      throw new NotFoundException(`Template with ID ${templateId} not found`);
    }

    if (!template.preview_image_url) {
      throw new NotFoundException(
        `Template ${templateId} does not have a thumbnail`,
      );
    }

    if (!this.isOwnThumbnailKey(template, template.preview_image_url)) {
      this.logger.warn(
        `Not signing the preview of template ${templateId}: not one of its thumbnail files`,
      );
      throw new NotFoundException(
        `Template ${templateId} does not have a thumbnail`,
      );
    }

    // Use centralized method to resolve storage key to public URL
    return await this.storageService.getPublicUrl(template.preview_image_url);
  }

  // Private helper methods
  /**
   * Constructs the storage path for a template's thumbnail.
   * This ensures consistent path generation across all operations.
   * The user ID is sanitized to ensure filesystem compatibility.
   */
  private getThumbnailPath(template: {
    id: string;
    auth0_user_id: string | null;
  }): string {
    if (template.auth0_user_id) {
      const sanitizedUserId = sanitizeUserIdForStorage(template.auth0_user_id);
      return `thumbnails/${sanitizedUserId}/templates/template-${template.id}.jpg`;
    }
    return `thumbnails/public/templates/template-${template.id}.jpg`;
  }

  /**
   * True when a stored preview key is one of this template's own thumbnail
   * files: where {@link getThumbnailPath} puts it, or where it was put
   * before October 29 2025 (the raw user id, no `templates/` folder, a
   * `-<time>` suffix). A preview is only ever signed, copied or deleted
   * through such a key, never through one pointing elsewhere.
   */
  private isOwnThumbnailKey(
    template: { id: string; auth0_user_id: string | null },
    storageKey: string,
  ): boolean {
    // Cheap check first: the storage parses (and logs an error for) any other key.
    if (!storageKey.includes(`/template-${template.id}`)) {
      return false;
    }
    let storagePath: string;
    try {
      storagePath = this.storageService.getPathFromUrl(storageKey);
    } catch {
      return false;
    }
    const folders = template.auth0_user_id
      ? [
          sanitizeUserIdForStorage(template.auth0_user_id),
          template.auth0_user_id,
        ]
      : ['public'];
    return folders.some((folder) =>
      [
        `thumbnails/${folder}/templates/template-${template.id}`,
        `thumbnails/${folder}/template-${template.id}`,
      ].some(
        (prefix) =>
          storagePath.startsWith(prefix) &&
          /^(-\d+)?\.jpg$/.test(storagePath.slice(prefix.length)),
      ),
    );
  }

  private mapTemplateToDto(
    template: BaseTemplate & { styleRelations?: Array<{ style_id: string }> },
  ): DetailedTemplateDto {
    return {
      id: template.id,
      name: template.name,
      description: template.description,
      style_variables: template.style_variables as unknown as StyleVariables,
      preview_image_url: template.preview_image_url,
      created_at: template.created_at,
      updated_at: template.updated_at,
      styleIds:
        template.styleRelations?.map((relation) => relation.style_id) || [],
      auth0_user_id: template.auth0_user_id,
      is_public: template.is_public,
      has_photo_spot: template.has_photo_spot,
      check: summarizeCheck(template.check_report),
    };
  }

  private mapStyleToDto(style: TemplateStyle): TemplateStyleDto {
    return {
      id: style.id,
      name: style.name,
      description: style.description,
      sort_order: style.sort_order,
      created_at: style.created_at,
      updated_at: style.updated_at,
    };
  }

  async composeTemplate(templateId: string): Promise<ComposedTemplate> {
    this.logger.log(`Composing template ${templateId}`);

    try {
      const composed =
        await this.templateCompositionService.composeTemplate(templateId);
      this.logger.log(`Successfully composed template ${templateId}`);
      return composed;
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof UnprocessableEntityException
      ) {
        throw error;
      }
      this.logger.error(
        `Error composing template: ${(error as Error).message}`,
      );
      throw new BadRequestException('Failed to compose template');
    }
  }

  /**
   * The template's HTML rendered with the given CV data (the sample data
   * without any), through the same compile the PDF export uses. A template
   * that does not compile or render is the template's fault, so it is a 422.
   * Given data, the photo is the user's, read only when the page shows a
   * photo spot; the placeholder when they have none or it cannot be read.
   * With the user's `cvId` it is that CV's photo; any other `cvId` is ignored.
   * Whatever the request holds for it is overwritten.
   */
  async renderTemplate(
    templateId: string,
    userId: string,
    data?: Record<string, unknown>,
    cvId?: string,
  ): Promise<{ html: string }> {
    const composed = await this.composeTemplate(templateId);
    try {
      if (!data) {
        return {
          html: this.handlebarsService.compile(
            composed.html,
            DEFAULT_PLACEHOLDER_DATA,
          ),
        };
      }
      const html = this.handlebarsService.compile(
        composed.html,
        withPhoto(data, null),
      );
      if (!html.includes(PLACEHOLDER_PHOTO)) return { html };
      let photo: string | null = null;
      try {
        photo = await this.userPhotoService.dataUriFor(userId, cvId);
      } catch (error) {
        this.logger.error(
          `Could not read the photo of user ${userId}: ${(error as Error).message}`,
        );
      }
      if (!photo) return { html };
      return {
        html: this.handlebarsService.compile(
          composed.html,
          withPhoto(data, photo),
        ),
      };
    } catch (error) {
      const firstLine = (
        error instanceof Error ? error.message : String(error)
      ).split('\n')[0];
      this.logger.warn(`Template ${templateId} failed to render: ${firstLine}`);
      throw new UnprocessableEntityException({
        message: `Template rendering error: ${firstLine}`,
        code: 'TEMPLATE_RENDER_FAILED',
      });
    }
  }

  /**
   * Get base CSS for a template (without CSS variables or A4 constraints).
   * Used for PDF generation where variables are generated fresh from CV customizations.
   */
  async getBaseCss(templateId: string): Promise<string> {
    this.logger.log(`Getting base CSS for template ${templateId}`);

    try {
      const baseCss =
        await this.templateCompositionService.getBaseCss(templateId);
      this.logger.log(
        `Successfully retrieved base CSS for template ${templateId}`,
      );
      return baseCss;
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(`Error getting base CSS: ${(error as Error).message}`);
      throw new BadRequestException('Failed to get base CSS');
    }
  }

  async generateAndUploadThumbnail(templateId: string): Promise<void> {
    this.logger.log(`Generating thumbnail for template ${templateId}`);

    try {
      // Fetch the template
      const template = await this.prisma.template.findUnique({
        where: { id: templateId },
      });

      if (!template) {
        throw new NotFoundException(`Template with ID ${templateId} not found`);
      }

      this.logger.log(
        `Loaded default placeholder data for template ${templateId}`,
      );

      // Determine which HTML and CSS to use based on template structure
      // Use composition for new structure
      this.logger.log(
        `Template ${templateId} uses new structure, composing template`,
      );
      const composed = await this.composeTemplate(templateId);
      const templateHtml = composed.html;
      const templateCss = composed.css;
      const styleVariables = composed.variables;

      // Compile the template HTML with dummy data
      const compiledHtml = this.handlebarsService.compile(
        templateHtml,
        DEFAULT_PLACEHOLDER_DATA,
      );

      this.logger.log(`Compiled template HTML for ${templateId}`);
      this.logger.debug(
        `Compiled HTML length: ${compiledHtml.length} characters`,
      );
      if (compiledHtml.length < 100) {
        this.logger.warn(
          `Compiled HTML seems too short (${compiledHtml.length} chars), skipping thumbnail generation`,
        );
        return; // Skip thumbnail generation for empty/invalid HTML
      }

      // Generate thumbnail image with high resolution for template preview
      const thumbnailBuffer =
        await this.thumbnailGenerationService.generateThumbnail(
          compiledHtml,
          styleVariables,
          templateCss,
          {
            width: 182,
            height: 255,
          },
        );

      this.logger.log(`Generated thumbnail image for ${templateId}`);

      // Determine storage path for JPEG thumbnail using consistent helper method
      const storagePath = this.getThumbnailPath(template);

      // Upload to storage
      const uploadResult = await this.storageService.upload(
        thumbnailBuffer,
        storagePath,
        'image/jpeg',
      );

      this.logger.log(
        `Uploaded thumbnail for ${templateId} to ${uploadResult.path}`,
      );

      // Update template with preview image URL
      await this.prisma.template.update({
        where: { id: templateId },
        data: { preview_image_url: uploadResult.url },
      });

      this.logger.log(
        `Successfully updated template ${templateId} with thumbnail URL`,
      );
    } catch (error) {
      const errorMessage = `Failed to generate and upload thumbnail for template ${templateId}`;
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorStack = error.stack;
      }
      this.logger.error(errorMessage, errorStack);
      throw new BadRequestException(
        `Failed to generate thumbnail: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }
}
