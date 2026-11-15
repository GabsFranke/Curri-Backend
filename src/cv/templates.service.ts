import {
  Injectable,
  NotFoundException,
  BadRequestException,
  HttpException,
  InternalServerErrorException,
  UnprocessableEntityException,
  ForbiddenException,
  Inject,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  publicTemplateReadOnly,
  templateAccessDenied,
  templateNotFound,
} from './cv-errors';
import {
  DetailedTemplateDto,
  CreateTemplateInput,
  UpdateTemplateDto,
  PaginatedTemplatesDto,
  TemplateListItemDto,
  TemplateRowsDto,
  TemplateStyleInUseDto,
  MostUsedTemplateDto,
  TemplateStyleDto,
} from './dto/template.dto';
import { TemplateStyle, Prisma } from '@prisma/client';
import { LoggerService } from '../logger/logger.service';
import { TemplateRepository } from './repositories/template.repository';
import {
  WITH_PHOTO_GROUP,
  YOURS_GROUP,
  groupWhere,
  isTemplateGroup,
  isTemplateSort,
  searchWhere,
} from './template-groups';
import {
  TEMPLATE_CARD_HEIGHT,
  TEMPLATE_CARD_WEBP_QUALITY,
  TEMPLATE_CARD_WIDTH,
  TEMPLATE_IMAGE_CACHE_CONTROL,
  TEMPLATE_IMAGE_CONTENT_TYPE,
  TEMPLATE_IMAGE_QUEUE,
  type TemplateImageQueue,
  isTemplateImageSuffix,
  localizedPreviewOf,
  pageKeysOf,
  saveLocalizedCardKey,
  saveLocalizedPageKeys,
  saveTemplateCardKey,
  saveTemplatePageKeys,
  templateImagePath,
} from './template-thumbnail.store';
import { siteLocale, translationOf, withLocale } from './template-locale';
import { StyleGenerationService } from './style-generation.service';
import type { StyleVariables } from 'src/cv/style-generation.service';
import { ThumbnailGenerationService } from './thumbnail-generation.service';
import { HandlebarsService } from './handlebars.service';
import { SceneBakeService } from './scene-bake.service';
import { injectScenes } from './scene-inject.util';
import { summarizeCheck } from './template-check.util';
import { UserPhotoService, withPhoto } from './user-photo.service';
import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import type { StorageService } from '../storage/storage.service.interface';
import { STORAGE_SERVICE } from '../storage/storage.service.interface';
import {
  SAMPLE_PERSONAS,
  SAMPLE_SECTION_VISIBILITY,
  avatarOfDataUri,
  buildSampleCv,
  findPersona,
  personaForId,
  samplePersonaSummaries,
  type SampleOptions,
  type SamplePerson,
  type SamplePersonaSummary,
} from './sample-cv/sample-cv';
import {
  OWN_PERSONA_ID,
  parseStoredPersona,
  personOfStored,
} from './sample-cv/template-persona';
import { localizedPerson } from './sample-cv/persona-i18n';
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
    throw new BadRequestException({
      message: `The style variables are ${Math.ceil(size / 1024)} KB, over the ${MAX_TEMPLATE_BYTES / 1024} KB limit. Remove variables you do not use.`,
      code: 'STYLE_VARIABLES_TOO_LARGE',
      params: {
        sizeKb: Math.ceil(size / 1024),
        limitKb: MAX_TEMPLATE_BYTES / 1024,
      },
    });
  }
}

/**
 * How much of a spot's declared size the view render draws. The editor shows
 * an A4 page at about 96 dpi and a spot is declared for 150 dpi, so 0.64.
 */
export const VIEW_SCENE_SCALE = 0.64;

/** The largest style_variables a render request may carry. */
const VIEW_STYLE_VARIABLES_MAX_BYTES = 64 * 1024;

/** What composeTemplate may be asked for besides the template. */
export interface ComposeOptions {
  /** The style variables the scene pictures are drawn from; the template's own by default. */
  variables?: StyleVariables;
  /** How much of each spot's declared size to draw; 1 by default. */
  scale?: number;
  /** False skips drawing the scene pictures; true by default. */
  scenes?: boolean;
}

// Define a type that includes the style relations for templates
type TemplateWithRelations = Prisma.TemplateGetPayload<{
  include: {
    styleRelations: { include: { style: true } };
  };
}>;

// Define a base template type that can be extended
type BaseTemplate = Prisma.TemplateGetPayload<null>;

/** The locale of a localized image: a site language other than English; undefined for English or anything else. */
function otherLocale(locale?: string): string | undefined {
  const language = siteLocale(locale);
  return language === 'en' ? undefined : language;
}

/** The templates a Curri tool lists at once; the rest is reached by narrowing. */
export const AGENT_TEMPLATE_LIST_LIMIT = 30;
/** A description in a tool's list is cut here, so 30 entries stay short. */
const AGENT_DESCRIPTION_MAX = 160;

export interface AgentTemplateListItem {
  id: string;
  name: string;
  description: string | null;
  is_public: boolean;
  is_owner: boolean;
}

/**
 * The groups a tool's `group` argument takes. A style is narrowed through
 * `search`, which matches style names.
 */
export const AGENT_TEMPLATE_GROUP_IDS = [YOURS_GROUP, WITH_PHOTO_GROUP] as [
  string,
  ...string[],
];

/**
 * The line that ends a tool's list when templates are left out, or '' when
 * all are shown: how many are missing and how to narrow.
 */
export function templateListNote(shown: number, total: number): string {
  if (total <= shown) {
    return '';
  }
  return `${total - shown} more templates match and are not shown (your own are listed first). Narrow the list with group (${AGENT_TEMPLATE_GROUP_IDS.join(', ')}) or search (a word from a name, description or style).`;
}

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
    @Inject(forwardRef(() => TEMPLATE_IMAGE_QUEUE))
    private readonly imageQueue: TemplateImageQueue,
    @Optional() private readonly sceneBake?: SceneBakeService,
  ) {}

  /** One template; with a site `locale` its description and images in that language (English where it has none). */
  async getTemplateById(
    templateId: string,
    locale?: string,
  ): Promise<DetailedTemplateDto> {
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
      throw templateNotFound(templateId);
    }

    this.logger.log(`Found template: ${template.name}`);
    const view = withLocale(template, locale);
    const dto = this.mapTemplateToDto(view);
    await this.attachImageUrls(dto, view);
    return dto;
  }

  /** The styles on the templates the user can see, most used first. */
  getStylesInUse(auth0_user_id: string): Promise<TemplateStyleInUseDto[]> {
    return this.templateRepository.findStylesInUse(auth0_user_id);
  }

  /**
   * The gallery's rows (one per style, or with and without photo) for a batch
   * at a time: the rows, their first `cards` templates and the templates of
   * all of them once. Public templates only. The numbers are clamped.
   */
  async getTemplateRows(
    by: string,
    options: {
      offset?: number;
      rows?: number;
      cards?: number;
      sort?: string;
      photo?: boolean;
      styleIds?: string[];
      locale?: string;
    } = {},
  ): Promise<TemplateRowsDto> {
    if (by !== 'style' && by !== 'photo') {
      throw new BadRequestException(`Unknown template rows grouping "${by}"`);
    }
    const sort = options.sort ?? 'newest';
    if (!isTemplateSort(sort)) {
      throw new BadRequestException(`Unknown template sort "${sort}"`);
    }
    const offset = Math.max(Math.floor(options.offset ?? 0) || 0, 0);
    const rowCount = Math.min(
      Math.max(Math.floor(options.rows ?? 6) || 1, 1),
      20,
    );
    const cards = Math.min(
      Math.max(Math.floor(options.cards ?? 6) || 1, 1),
      12,
    );

    const { rows, templates, totalRows } =
      await this.templateRepository.findTemplateRows(by, {
        offset,
        rows: rowCount,
        cards,
        sort: sort,
        photo: options.photo === true,
        styleIds: options.styleIds,
      });

    const items = await Promise.all(
      templates.map(async (template) => {
        const view = withLocale(template, options.locale);
        const dto = this.mapListItem(view);
        await this.attachImageUrls(dto, view);
        return dto;
      }),
    );
    return {
      rows,
      templates: items,
      totalRows,
      nextOffset: offset + rowCount < totalRows ? offset + rowCount : null,
    };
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
      throw templateNotFound(templateId);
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
    throw templateAccessDenied();
  }

  /**
   * A short list of templates for Curri's tools: the caller's own first, then
   * the public ones, each by name, at most {@link AGENT_TEMPLATE_LIST_LIMIT}.
   * `group` and `search` narrow it as the gallery does (a group lists public
   * templates, `yours` the caller's own, a search both). Only the fields the
   * tools print are read, and `total` counts everything that matches.
   */
  async listTemplatesForAgent(
    auth0UserId: string,
    options: { group?: string; search?: string } = {},
  ): Promise<{ templates: AgentTemplateListItem[]; total: number }> {
    const { group } = options;
    if (group && !isTemplateGroup(group)) {
      throw new BadRequestException(`Unknown template group "${group}"`);
    }
    const search = options.search?.trim();
    const matching: Prisma.TemplateWhereInput = {
      AND: [
        groupWhere(group, auth0UserId),
        ...(search ? [searchWhere(search)] : []),
      ],
    };
    const select = {
      id: true,
      name: true,
      description: true,
      is_public: true,
      auth0_user_id: true,
    } satisfies Prisma.TemplateSelect;
    const orderBy: Prisma.TemplateOrderByWithRelationInput[] = [
      { name: 'asc' },
      { id: 'asc' },
    ];

    const [total, own] = await Promise.all([
      this.prisma.template.count({ where: matching }),
      this.prisma.template.findMany({
        where: { AND: [matching, { auth0_user_id: auth0UserId }] },
        select,
        orderBy,
        take: AGENT_TEMPLATE_LIST_LIMIT,
      }),
    ]);
    const others =
      own.length < AGENT_TEMPLATE_LIST_LIMIT
        ? await this.prisma.template.findMany({
            where: {
              AND: [
                matching,
                {
                  OR: [
                    { auth0_user_id: null },
                    { auth0_user_id: { not: auth0UserId } },
                  ],
                },
              ],
            },
            select,
            orderBy,
            take: AGENT_TEMPLATE_LIST_LIMIT - own.length,
          })
        : [];

    return {
      total,
      templates: [...own, ...others].map((t) => ({
        id: t.id,
        name: t.name,
        description:
          t.description && t.description.length > AGENT_DESCRIPTION_MAX
            ? `${t.description.slice(0, AGENT_DESCRIPTION_MAX)}...`
            : t.description,
        is_public: t.is_public,
        is_owner: t.auth0_user_id === auth0UserId,
      })),
    };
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
      throw new BadRequestException({
        message: 'Invalid style variables structure',
        code: 'INVALID_STYLE_VARIABLES',
      });
    }

    // Check if template name is unique for this user
    const existingTemplate = await this.prisma.template.findFirst({
      where: {
        name: createTemplateDto.name,
        auth0_user_id,
      },
    });

    if (existingTemplate) {
      throw new BadRequestException({
        message: 'Template name must be unique',
        code: 'TEMPLATE_NAME_NOT_UNIQUE',
      });
    }

    // Validate styles if provided
    if (createTemplateDto.styleIds && createTemplateDto.styleIds.length > 0) {
      for (const styleId of createTemplateDto.styleIds) {
        const style =
          await this.templateRepository.findTemplateStyleById(styleId);
        if (!style) {
          throw new NotFoundException({
            message: `Style with ID ${styleId} not found`,
            code: 'STYLE_ID_NOT_FOUND',
            params: { styleId },
          });
        }
      }
    }

    try {
      const template = await this.templateRepository.createTemplate(
        auth0_user_id,
        createTemplateDto,
      );
      this.logger.log(`Created template with ID: ${template.id}`);

      // The card and the page images, from the queue (no Chrome in the request)
      this.queueImageGeneration(template.id);

      return this.mapTemplateToDto(template);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(`Error creating template: ${(error as Error).message}`);
      throw new InternalServerErrorException('Failed to create template');
    }
  }

  async getTemplatesForUser(
    auth0_user_id: string,
    page: number = 1,
    limit: number = 10,
    isPublic?: boolean,
    styleIds?: string[],
    group?: string,
    q?: string,
    options: { sort?: string; photo?: boolean; locale?: string } = {},
  ): Promise<PaginatedTemplatesDto> {
    if (group !== undefined && !isTemplateGroup(group)) {
      throw new BadRequestException(`Unknown template group "${group}"`);
    }
    if (options.sort !== undefined && !isTemplateSort(options.sort)) {
      throw new BadRequestException(`Unknown template sort "${options.sort}"`);
    }
    // A page holds 100 templates at most
    const take = Math.min(Math.max(Math.floor(limit) || 1, 1), 100);
    const pageNumber = Math.max(Math.floor(page) || 1, 1);
    const search = q?.trim() || undefined;
    this.logger.log(
      `Fetching templates for user ${auth0_user_id}, page ${pageNumber}, limit ${take}`,
    );

    try {
      const { templates, total } =
        await this.templateRepository.findTemplatesForUser(
          auth0_user_id,
          pageNumber,
          take,
          isPublic,
          styleIds,
          group,
          search,
          {
            sort: options.sort,
            photo: options.photo,
          },
        );

      // Generate image URLs for all templates in parallel
      const data = await Promise.all(
        templates.map(async (template) => {
          const view = withLocale(template, options.locale);
          const dto = this.mapListItem(view);
          await this.attachImageUrls(dto, view);
          return dto;
        }),
      );

      return {
        data,
        total,
        limit: take,
        page: pageNumber,
        totalPages: Math.ceil(total / take),
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(
        `Error fetching templates: ${(error as Error).message}`,
      );
      throw new InternalServerErrorException('Failed to fetch templates');
    }
  }

  /**
   * The templates the user's CVs use, most used first, as list items with the
   * number of CVs. Only templates the user may read. `limit` is clamped to 1 to 24.
   */
  async getMostUsedTemplates(
    auth0_user_id: string,
    limit: number = 6,
    locale?: string,
  ): Promise<MostUsedTemplateDto[]> {
    const take = Math.min(Math.max(Math.floor(limit) || 1, 1), 24);
    const used = await this.templateRepository.findMostUsedTemplates(
      auth0_user_id,
      take,
    );
    return Promise.all(
      used.map(async ({ template, cv_count }) => {
        const view = withLocale(template, locale);
        const dto = { ...this.mapListItem(view), cv_count };
        await this.attachImageUrls(dto, view);
        return dto;
      }),
    );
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
        throw new BadRequestException({
          message: 'Invalid style variables structure',
          code: 'INVALID_STYLE_VARIABLES',
        });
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
        throw new BadRequestException({
          message: 'Template name must be unique',
          code: 'TEMPLATE_NAME_NOT_UNIQUE',
        });
      }
    }

    // Validate styles if provided
    if (updateTemplateDto.styleIds) {
      for (const styleId of updateTemplateDto.styleIds) {
        const style =
          await this.templateRepository.findTemplateStyleById(styleId);
        if (!style) {
          throw new NotFoundException({
            message: `Style with ID ${styleId} not found`,
            code: 'STYLE_ID_NOT_FOUND',
            params: { styleId },
          });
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
        this.queueImageGeneration(template.id);
      }

      return this.mapTemplateToDto(template);
    } catch (error) {
      if (error instanceof Error && error.message.includes('access denied')) {
        throw new ForbiddenException({
          message: 'You can only update your own templates',
          code: 'TEMPLATE_UPDATE_FORBIDDEN',
        });
      }
      if (error instanceof HttpException) throw error;
      this.logger.error(`Error updating template: ${(error as Error).message}`);
      throw new InternalServerErrorException('Failed to update template');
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
        select: {
          id: true,
          auth0_user_id: true,
          preview_image_url: true,
          preview_pages: true,
        },
      });

      // Delete template from database
      await this.templateRepository.deleteTemplate(templateId, auth0_user_id);
      this.logger.log(`Deleted template with ID: ${templateId}`);

      // The card and page images; a key that is not one of the template's own files is left alone
      if (template) {
        for (const key of [
          template.preview_image_url,
          ...pageKeysOf(template.preview_pages),
        ]) {
          if (key) await this.deleteImageFile(template, key);
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('access denied')) {
        throw new ForbiddenException({
          message: 'You can only delete your own templates',
          code: 'TEMPLATE_DELETE_FORBIDDEN',
        });
      }
      if (
        error instanceof Error &&
        error.message.includes('being used by CVs')
      ) {
        throw new BadRequestException({
          message: 'Cannot delete template that is being used by CVs',
          code: 'TEMPLATE_IN_USE',
        });
      }
      if (error instanceof HttpException) throw error;
      this.logger.error(`Error deleting template: ${(error as Error).message}`);
      throw new InternalServerErrorException('Failed to delete template');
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
        throw templateNotFound(templateId);
      }

      // Check for access rights before proceeding
      // Users can duplicate their own templates OR public templates
      const isOwner = originalTemplate.auth0_user_id === auth0_user_id;
      const isPublic = originalTemplate.is_public;

      if (!isOwner && !isPublic) {
        throw templateAccessDenied();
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
          // Same format as the source (an old .jpg is replaced when the card is next generated).
          // The page images are not copied: the copy has none until its first generation.
          const destinationPath = templateImagePath(
            newTemplate.auth0_user_id
              ? sanitizeUserIdForStorage(newTemplate.auth0_user_id)
              : null,
            newTemplate.id,
            { extension: sourcePath.endsWith('.jpg') ? '.jpg' : '.webp' },
          );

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
      if (error instanceof HttpException) throw error;
      if (error instanceof Error && error.message.includes('access denied')) {
        throw templateAccessDenied();
      }
      this.logger.error(
        `Error duplicating template: ${(error as Error).message}`,
      );
      throw new InternalServerErrorException('Failed to duplicate template');
    }
  }

  // Template Style operations
  async getTemplateStyles(): Promise<TemplateStyleDto[]> {
    this.logger.log('Fetching all template styles');

    try {
      const styles = await this.templateRepository.findAllTemplateStyles();
      return styles.map((style) => this.mapStyleToDto(style));
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(`Error fetching styles: ${(error as Error).message}`);
      throw new InternalServerErrorException('Failed to fetch template styles');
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
      if (error instanceof HttpException) throw error;
      this.logger.error(
        `Error fetching styles by names: ${(error as Error).message}`,
      );
      throw new InternalServerErrorException('Failed to fetch styles by names');
    }
  }

  async getTopStyles(limit: number): Promise<TemplateStyleDto[]> {
    this.logger.log(`Fetching top ${limit} template styles`);

    try {
      const styles = await this.templateRepository.findTopTemplateStyles(limit);
      return styles.map((style) => this.mapStyleToDto(style));
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(
        `Error fetching top styles: ${(error as Error).message}`,
      );
      throw new InternalServerErrorException(
        'Failed to fetch top template styles',
      );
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
        throw templateNotFound(templateId);
      }

      if (template.auth0_user_id !== auth0_user_id) {
        throw new ForbiddenException({
          message: 'You can only modify styles for your own templates',
          code: 'TEMPLATE_STYLES_FORBIDDEN',
        });
      }

      // Prevent editing public templates
      if (template.is_public) {
        throw publicTemplateReadOnly();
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
        throw new NotFoundException({
          message: `The following styles were not found: ${missingNames.join(', ')}`,
          code: 'STYLES_NOT_FOUND',
          params: { names: missingNames.join(', ') },
        });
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
      if (error instanceof HttpException) throw error;
      this.logger.error(
        `Error setting template styles: ${(error as Error).message}`,
      );
      throw new InternalServerErrorException('Failed to set template styles');
    }
  }

  async getTemplateStyleById(styleId: string): Promise<TemplateStyleDto> {
    this.logger.log(`Fetching style with ID: ${styleId}`);

    try {
      const style =
        await this.templateRepository.findTemplateStyleById(styleId);
      if (!style) {
        throw new NotFoundException({
          message: `Style with ID ${styleId} not found`,
          code: 'STYLE_ID_NOT_FOUND',
          params: { styleId },
        });
      }
      return this.mapStyleToDto(style);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(`Error fetching style: ${(error as Error).message}`);
      throw new InternalServerErrorException('Failed to fetch template style');
    }
  }

  async getThumbnailSignedUrl(templateId: string): Promise<string> {
    this.logger.log(`Getting thumbnail signed URL for template ${templateId}`);

    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { id: true, auth0_user_id: true, preview_image_url: true },
    });

    if (!template) {
      throw templateNotFound(templateId);
    }

    if (!template.preview_image_url) {
      throw new NotFoundException({
        message: `Template ${templateId} does not have a thumbnail`,
        code: 'TEMPLATE_THUMBNAIL_MISSING',
        params: { templateId },
      });
    }

    if (!this.isOwnThumbnailKey(template, template.preview_image_url)) {
      this.logger.warn(
        `Not signing the preview of template ${templateId}: not one of its thumbnail files`,
      );
      throw new NotFoundException({
        message: `Template ${templateId} does not have a thumbnail`,
        code: 'TEMPLATE_THUMBNAIL_MISSING',
        params: { templateId },
      });
    }

    // The same URL all hour, so the browser keeps the image
    return await this.storageService.getCacheableUrl(
      template.preview_image_url,
    );
  }

  // Private helper methods
  /**
   * True when a stored key is one of this template's own image files (card or
   * page image, see {@link isTemplateImageSuffix}): in the owner's folder, or
   * where it was put before October 29 2025 (the raw user id, no `templates/`
   * folder, a `-<time>` suffix). An image is only ever signed, copied or
   * deleted through such a key, never through one pointing elsewhere.
   */
  isOwnThumbnailKey(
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
          isTemplateImageSuffix(storagePath.slice(prefix.length)),
      ),
    );
  }

  /** Deletes one of the template's own image files; a failure is only logged (the orphan cleanup finds it). */
  private async deleteImageFile(
    template: { id: string; auth0_user_id: string | null },
    storageKey: string,
  ): Promise<void> {
    if (!this.isOwnThumbnailKey(template, storageKey)) {
      this.logger.warn(
        `Not deleting an image of template ${template.id}: not one of its image files`,
      );
      return;
    }
    try {
      await this.storageService.delete(
        this.storageService.getPathFromUrl(storageKey),
      );
    } catch (error) {
      this.logger.warn(
        `Could not delete an image of template ${template.id}: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Sets the card and page image URLs of an item. A card key that is not the
   * template's own file is neither signed nor passed on (the client would ask
   * to sign it). The URLs are the same for an hour (`getCacheableUrl`), so the
   * browser keeps the images; a template without page images has `[]`.
   */
  private async attachImageUrls(
    dto: {
      preview_image_url: string | null;
      thumbnailUrl?: string | null;
      previewPageUrls: string[];
    },
    template: {
      id: string;
      auth0_user_id: string | null;
      preview_image_url: string | null;
      preview_pages: unknown;
    },
  ): Promise<void> {
    const card = template.preview_image_url;
    if (card && !this.isOwnThumbnailKey(template, card)) {
      dto.preview_image_url = null;
    } else if (card) {
      try {
        dto.thumbnailUrl = await this.storageService.getCacheableUrl(card);
      } catch (error) {
        // Continue without a URL rather than failing the entire request
        this.logger.warn(
          `Failed to generate thumbnail URL for template ${template.id}: ${(error as Error).message}`,
        );
      }
    }

    try {
      dto.previewPageUrls = await Promise.all(
        pageKeysOf(template.preview_pages)
          .filter((key) => this.isOwnThumbnailKey(template, key))
          .map((key) => this.storageService.getCacheableUrl(key)),
      );
    } catch (error) {
      // Half a set would show page 2 as page 1: the card stands in for all
      dto.previewPageUrls = [];
      this.logger.warn(
        `Failed to generate page image URLs for template ${template.id}: ${(error as Error).message}`,
      );
    }
  }

  /**
   * The page image keys saved on a template (the ones a new set replaces);
   * null when it has none. With a non-English `locale`, that locale's.
   */
  async readPageImageKeys(
    templateId: string,
    locale?: string,
  ): Promise<string[] | null> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { preview_pages: true, localized_previews: true },
    });
    if (!template) {
      throw templateNotFound(templateId);
    }
    const other = otherLocale(locale);
    if (other) {
      const { pages } = localizedPreviewOf(template.localized_previews, other);
      return pages.length > 0 ? pages : null;
    }
    return template.preview_pages === null
      ? null
      : pageKeysOf(template.preview_pages);
  }

  /**
   * Uploads a template's page images at new paths and saves their keys over
   * `previousKeys`, the ones read when the render started (when two renders
   * overlap, the first to save wins and the other's files are dropped). The
   * previous files are deleted once the new keys are saved. With a
   * non-English `locale` they are that locale's page images
   * (`localized_previews`).
   */
  async storePageImages(
    templateId: string,
    images: Buffer[],
    previousKeys: string[] | null,
    locale?: string,
  ): Promise<void> {
    const other = otherLocale(locale);
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { id: true, auth0_user_id: true },
    });
    if (!template) {
      throw templateNotFound(templateId);
    }
    const folderUser = template.auth0_user_id
      ? sanitizeUserIdForStorage(template.auth0_user_id)
      : null;
    // One timestamp for the set, `-p<n>` tells the pages apart
    const now = Date.now();
    const uploaded: string[] = [];
    try {
      for (const [index, image] of images.entries()) {
        const result = await this.storageService.upload(
          image,
          templateImagePath(folderUser, templateId, {
            now,
            page: index + 1,
            locale: other,
          }),
          TEMPLATE_IMAGE_CONTENT_TYPE,
          { cacheControl: TEMPLATE_IMAGE_CACHE_CONTROL },
        );
        uploaded.push(result.url);
      }
    } catch (error) {
      for (const key of uploaded) await this.deleteImageFile(template, key);
      throw error;
    }

    const saved = other
      ? await saveLocalizedPageKeys(
          this.prisma,
          templateId,
          other,
          uploaded,
          previousKeys,
        )
      : await saveTemplatePageKeys(
          this.prisma,
          templateId,
          uploaded,
          previousKeys,
        );
    if (saved !== 'saved') {
      // Deleted meanwhile, or another render saved first: drop this set
      for (const key of uploaded) await this.deleteImageFile(template, key);
      return;
    }
    for (const key of previousKeys ?? []) {
      if (!uploaded.includes(key)) await this.deleteImageFile(template, key);
    }
  }

  private mapTemplateToDto(
    template: BaseTemplate & {
      styleRelations?: Array<{
        style_id: string;
        style?: { id: string; name: string };
      }>;
    },
  ): DetailedTemplateDto {
    return {
      ...this.mapListItem(template),
      style_variables: template.style_variables as unknown as StyleVariables,
    };
  }

  /** The fields a list shows. The image URLs are filled by {@link attachImageUrls}. */
  private mapListItem(
    template: Pick<
      BaseTemplate,
      | 'id'
      | 'name'
      | 'description'
      | 'preview_image_url'
      | 'created_at'
      | 'updated_at'
      | 'auth0_user_id'
      | 'is_public'
      | 'has_photo_spot'
      | 'check_report'
    > & {
      styleRelations?: Array<{
        style_id: string;
        style?: { id: string; name: string };
      }>;
    },
  ): TemplateListItemDto {
    return {
      id: template.id,
      name: template.name,
      description: template.description,
      preview_image_url: template.preview_image_url,
      previewPageUrls: [],
      created_at: template.created_at,
      updated_at: template.updated_at,
      styleIds: template.styleRelations?.map((r) => r.style_id) || [],
      styles:
        template.styleRelations?.flatMap((r) =>
          r.style ? [{ id: r.style.id, name: r.style.name }] : [],
        ) || [],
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

  async composeTemplate(
    templateId: string,
    options: ComposeOptions = {},
  ): Promise<ComposedTemplate> {
    this.logger.log(`Composing template ${templateId}`);

    try {
      const composed =
        await this.templateCompositionService.composeTemplate(templateId);
      this.logger.log(`Successfully composed template ${templateId}`);
      return options.scenes === false
        ? composed
        : await this.withScenes(composed, options);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(
        `Error composing template: ${(error as Error).message}`,
      );
      throw new InternalServerErrorException('Failed to compose template');
    }
  }

  /**
   * The person a template's sample shows unless another is asked for: the
   * persona written for the template, else (a user's template) the one its id
   * gives, which never changes whatever else the user creates or deletes.
   * A Curri template takes its place among the Curri templates without a
   * persona of their own (ties in the creation time broken by id), into the
   * built-in personas the others were not given, so the gallery's templates
   * show different people; removing one is followed by regenerating the
   * images. In a locale other than English the person's cv is the translated
   * one when there is one (the template's `sample_persona_translations`, or
   * the built-in persona's translation), else the English.
   */
  private async defaultSamplePerson(
    templateId: string,
    locale: string = 'en',
  ): Promise<SamplePerson> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: {
        auth0_user_id: true,
        created_at: true,
        sample_persona: true,
        sample_persona_translations: true,
      },
    });
    if (!template) return localizedPerson(SAMPLE_PERSONAS[0], locale);
    const stored = parseStoredPersona(template.sample_persona);
    if (stored) {
      const translated =
        locale !== 'en' && 'cv' in stored
          ? parseStoredPersona(
              translationOf(template.sample_persona_translations, locale),
            )
          : null;
      return localizedPerson(personOfStored(translated ?? stored), locale);
    }
    if (template.auth0_user_id) {
      return localizedPerson(personaForId(templateId), locale);
    }
    const [before, assigned] = await Promise.all([
      this.prisma.template.count({
        where: {
          auth0_user_id: null,
          sample_persona: { equals: Prisma.DbNull },
          OR: [
            { created_at: { lt: template.created_at } },
            { created_at: template.created_at, id: { lt: templateId } },
          ],
        },
      }),
      this.assignedBuiltInPersonas(),
    ]);
    const free = SAMPLE_PERSONAS.filter((persona) => !assigned.has(persona.id));
    const pool = free.length > 0 ? free : SAMPLE_PERSONAS;
    return localizedPerson(pool[before % pool.length], locale);
  }

  /** The built-in personas Curri's templates were given (as `persona` or borrowed as `photo`); no photo data is read. */
  private async assignedBuiltInPersonas(): Promise<Set<string>> {
    const rows = await this.prisma.$queryRaw<
      { persona: string | null; photo: string | null }[]
    >`
      SELECT sample_persona ->> 'persona' AS persona, sample_persona ->> 'photo' AS photo
      FROM "user_content"."templates"
      WHERE auth0_user_id IS NULL AND sample_persona IS NOT NULL
    `;
    return new Set(
      rows.flatMap((row) => [row.persona, row.photo]).filter((id) => !!id),
    ) as Set<string>;
  }

  /** Every persona the template editor can show (the template's own written one first), and what this template's sample shows by default. */
  async samplePersonas(templateId: string): Promise<{
    default_persona: string;
    default_section_visibility: Record<string, boolean>;
    personas: SamplePersonaSummary[];
  }> {
    const [person, personas] = await Promise.all([
      this.defaultSamplePerson(templateId),
      samplePersonaSummaries(),
    ]);
    let listed = personas;
    if (person.id === OWN_PERSONA_ID) {
      listed = [
        {
          id: OWN_PERSONA_ID,
          full_name: person.cv.about_me.full_name,
          target_job_title: person.cv.about_me.target_job_title ?? '',
          avatar: person.photo ? await avatarOfDataUri(person.photo) : null,
        },
        ...personas,
      ];
    }
    return {
      default_persona: person.id,
      default_section_visibility: { ...SAMPLE_SECTION_VISIBILITY },
      personas: listed,
    };
  }

  /**
   * The sample CV a template's previews show: the asked persona (the
   * template's own when none or an unknown one is asked; `own` is its written
   * persona), with the asked sections in the asked order
   * (SAMPLE_SECTION_VISIBILITY by default), in the asked site `locale`
   * (English by default or for any other value).
   */
  async sampleCv(
    templateId: string,
    options?: SampleOptions | null,
  ): Promise<Record<string, unknown>> {
    const asked = options ?? {};
    const locale = siteLocale(asked.locale);
    const builtIn = findPersona(asked.persona);
    const person = builtIn
      ? localizedPerson(builtIn, locale)
      : await this.defaultSamplePerson(templateId, locale);
    return buildSampleCv(person, { ...asked, locale });
  }

  /**
   * The composed template with its scene pictures put in. The composed object
   * is cached by the composition service, so it is copied, never changed. A
   * scene that fails to bake leaves the page without its picture.
   */
  private async withScenes(
    composed: ComposedTemplate,
    options: ComposeOptions,
  ): Promise<ComposedTemplate> {
    if (!composed.scene_js || !this.sceneBake) return composed;
    try {
      const images = await this.sceneBake.bake(
        composed.scene_js,
        options.variables ?? composed.variables,
        { scale: options.scale ?? 1, untrusted: !composed.scene_trusted },
      );
      return { ...composed, html: injectScenes(composed.html, images) };
    } catch (error) {
      const first = ((error as Error)?.message ?? String(error)).split('\n')[0];
      this.logger.warn(`Scene bake failed, rendering without it: ${first}`);
      return composed;
    }
  }

  /**
   * The template's HTML rendered with the given CV data (a persona's sample
   * CV without any, see {@link sampleCv}), through the same compile the PDF
   * export uses. A template that does not compile or render is the
   * template's fault, so it is a 422.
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
    sample?: SampleOptions | null,
    styleVariables?: StyleVariables,
    scenes?: boolean,
  ): Promise<{ html: string }> {
    if (styleVariables !== undefined) {
      const size = Buffer.byteLength(JSON.stringify(styleVariables) ?? '');
      if (size > VIEW_STYLE_VARIABLES_MAX_BYTES) {
        throw new BadRequestException({
          message: `style_variables is ${Math.ceil(size / 1024)} KB, over the ${VIEW_STYLE_VARIABLES_MAX_BYTES / 1024} KB limit.`,
          code: 'VIEW_STYLE_VARIABLES_TOO_LARGE',
          params: {
            sizeKb: Math.ceil(size / 1024),
            limitKb: VIEW_STYLE_VARIABLES_MAX_BYTES / 1024,
          },
        });
      }
    }
    const composed = await this.composeTemplate(templateId, {
      variables: styleVariables,
      scale: VIEW_SCENE_SCALE,
      scenes,
    });
    if (!data) {
      // Read before the compile: a failure here is not the template's fault
      const sampleData = await this.sampleCv(templateId, sample);
      try {
        return {
          html: this.handlebarsService.compile(composed.html, sampleData),
        };
      } catch (error) {
        throw this.renderFailure(templateId, error);
      }
    }
    try {
      // A template stored with a photo spot reads the photo first and renders
      // once. Any other renders with the placeholder, and again with the photo
      // if the output shows the placeholder anyway: the output decides.
      if (composed.has_photo_spot) {
        const photo = await this.photoOrNull(userId, cvId);
        return {
          html: this.handlebarsService.compile(
            composed.html,
            withPhoto(data, photo),
          ),
        };
      }
      const html = this.handlebarsService.compile(
        composed.html,
        withPhoto(data, null),
      );
      if (!html.includes(PLACEHOLDER_PHOTO)) return { html };
      const photo = await this.photoOrNull(userId, cvId);
      if (!photo) return { html };
      return {
        html: this.handlebarsService.compile(
          composed.html,
          withPhoto(data, photo),
        ),
      };
    } catch (error) {
      throw this.renderFailure(templateId, error);
    }
  }

  /** The user's photo for a render, or null when they have none or it cannot be read. */
  private async photoOrNull(
    userId: string,
    cvId?: string,
  ): Promise<string | null> {
    try {
      return await this.userPhotoService.dataUriFor(userId, cvId);
    } catch (error) {
      this.logger.error(
        `Could not read the photo of user ${userId}: ${(error as Error).message}`,
      );
      return null;
    }
  }

  /** A template that does not compile or render: a 422 with the error's first line. */
  private renderFailure(
    templateId: string,
    error: unknown,
  ): UnprocessableEntityException {
    const firstLine = (
      error instanceof Error ? error.message : String(error)
    ).split('\n')[0];
    this.logger.warn(`Template ${templateId} failed to render: ${firstLine}`);
    return new UnprocessableEntityException({
      message: `Template rendering error: ${firstLine}`,
      code: 'TEMPLATE_RENDER_FAILED',
    });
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
      if (error instanceof HttpException) throw error;
      this.logger.error(`Error getting base CSS: ${(error as Error).message}`);
      throw new InternalServerErrorException('Failed to get base CSS');
    }
  }

  /**
   * Queues the card and the page images of a template (see
   * `ThumbnailDebounceService.queueTemplateImages`). A failure to queue
   * is logged: the template is saved either way.
   */
  queueImageGeneration(templateId: string): void {
    try {
      this.imageQueue.queueTemplateImages(templateId);
    } catch (error) {
      this.logger.error(
        `Could not queue the images of template ${templateId}: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Draws and stores the card image of a template; with a non-English site
   * `locale`, the card of its sample in that language, kept in
   * `localized_previews`.
   */
  /**
   * Stores an English card image made elsewhere (a copy of another site's), as
   * a render's would be: a new path, saved only over the key there was, the old
   * file removed.
   */
  async storeCardImage(templateId: string, image: Buffer): Promise<void> {
    const template = await this.prisma.template.findUnique({
      where: { id: templateId },
      select: { id: true, auth0_user_id: true, preview_image_url: true },
    });
    if (!template) {
      throw templateNotFound(templateId);
    }
    await this.storeCard(template, image, template.preview_image_url);
  }

  /** Uploads a card image under a new path and saves its key over `previousKey` (the locale's card for `other`). */
  private async storeCard(
    template: { id: string; auth0_user_id: string | null },
    image: Buffer,
    previousKey: string | null,
    other?: string,
  ): Promise<void> {
    const templateId = template.id;
    // A new path per generation, so a cached older image is never shown
    const storagePath = templateImagePath(
      template.auth0_user_id
        ? sanitizeUserIdForStorage(template.auth0_user_id)
        : null,
      template.id,
      { locale: other },
    );
    const uploadResult = await this.storageService.upload(
      image,
      storagePath,
      TEMPLATE_IMAGE_CONTENT_TYPE,
      { cacheControl: TEMPLATE_IMAGE_CACHE_CONTROL },
    );
    this.logger.log(
      `Uploaded thumbnail for ${templateId} to ${uploadResult.path}`,
    );
    // Only over the key read before, so two renders cannot overwrite each other
    const saved = other
      ? await saveLocalizedCardKey(
          this.prisma,
          templateId,
          other,
          uploadResult.url,
          previousKey,
        )
      : await saveTemplateCardKey(
          this.prisma,
          templateId,
          uploadResult.url,
          previousKey,
        );
    if (saved !== 'saved') {
      // Deleted meanwhile, or another render saved first: drop this file
      await this.deleteImageFile(template, uploadResult.url);
      return;
    }
    this.logger.log(
      `Successfully updated template ${templateId} with thumbnail URL`,
    );
    // The previous card is no longer referenced
    if (previousKey && previousKey !== uploadResult.url) {
      await this.deleteImageFile(template, previousKey);
    }
  }

  async generateAndUploadThumbnail(
    templateId: string,
    locale?: string,
  ): Promise<void> {
    const other = otherLocale(locale);
    this.logger.log(
      `Generating thumbnail for template ${templateId}${other ? ` (${other})` : ''}`,
    );

    try {
      // Fetch the template
      const template = await this.prisma.template.findUnique({
        where: { id: templateId },
      });

      if (!template) {
        throw templateNotFound(templateId);
      }

      const previousKey = other
        ? localizedPreviewOf(template.localized_previews, other).card
        : template.preview_image_url;

      // Determine which HTML and CSS to use based on template structure
      // Use composition for new structure
      this.logger.log(
        `Template ${templateId} uses new structure, composing template`,
      );
      const composed = await this.composeTemplate(templateId);
      const templateHtml = composed.html;
      const templateCss = composed.css;
      const styleVariables = composed.variables;

      // Compile the template HTML with the template's sample CV
      const compiledHtml = this.handlebarsService.compile(
        templateHtml,
        await this.sampleCv(templateId, { locale: other }),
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

      // The card image: a small WebP the size of a gallery card
      const thumbnailBuffer =
        await this.thumbnailGenerationService.generateThumbnail(
          compiledHtml,
          styleVariables,
          templateCss,
          {
            width: TEMPLATE_CARD_WIDTH,
            height: TEMPLATE_CARD_HEIGHT,
            format: 'webp',
            quality: TEMPLATE_CARD_WEBP_QUALITY,
          },
        );

      this.logger.log(`Generated thumbnail image for ${templateId}`);

      await this.storeCard(template, thumbnailBuffer, previousKey, other);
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
