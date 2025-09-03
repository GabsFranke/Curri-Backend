import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  DetailedTemplateDto,
  CreateTemplateDto,
  UpdateTemplateDto,
  PaginatedTemplatesDto,
  TemplateCategoryDto,
  CreateTemplateCategoryDto,
} from './dto/template.dto';
import { Template, TemplateCategory } from '@prisma/client';
import { LoggerService } from '../logger/logger.service';
import { TemplateRepository } from './repositories/template.repository';
import { StyleGenerationService } from './style-generation.service';

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly templateRepository: TemplateRepository,
    private readonly styleGenerationService: StyleGenerationService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('cv');
  }

  async getTemplateById(templateId: string): Promise<DetailedTemplateDto> {
    this.logger.log(`Fetching template with ID: ${templateId}`);
    const template: Template | null = await this.prisma.template.findUnique({
      where: { id: templateId },
    });

    if (!template) {
      this.logger.warn(`Template with ID "${templateId}" not found`);
      throw new NotFoundException(`Template with ID "${templateId}" not found`);
    }

    this.logger.log(`Found template: ${template.name}`);
    // Map Prisma model to DTO
    // This is a direct mapping for now, but could include transformations if needed
    return {
      id: template.id,
      name: template.name,
      description: template.description,
      html_template: template.html_template,
      style_variables: template.style_variables as unknown as Record<
        string,
        unknown
      >,
      base_css: template.base_css,
      preview_image_url: template.preview_image_url,
      required_tier: template.required_tier,
      created_at: template.created_at,
      updated_at: template.updated_at,
      categoryId: template.categoryId,
      auth0_user_id: template.auth0_user_id,
      is_public: template.is_public,
    };
  }
  async getAvailableTemplates(): Promise<DetailedTemplateDto[]> {
    this.logger.log('Fetching all available templates');
    const templates: Template[] = await this.prisma.template.findMany({
      orderBy: {
        name: 'asc',
      },
    });

    this.logger.log(`Found ${templates.length} templates`);
    return templates.map((template) => ({
      id: template.id,
      name: template.name,
      description: template.description,
      html_template: template.html_template,
      style_variables: template.style_variables as unknown as Record<
        string,
        unknown
      >,
      base_css: template.base_css,
      preview_image_url: template.preview_image_url,
      required_tier: template.required_tier,
      created_at: template.created_at,
      updated_at: template.updated_at,
      categoryId: template.categoryId,
      auth0_user_id: template.auth0_user_id,
      is_public: template.is_public,
    }));
  }

  // Enhanced template CRUD operations
  async createTemplate(
    auth0_user_id: string,
    createTemplateDto: CreateTemplateDto,
  ): Promise<DetailedTemplateDto> {
    this.logger.log(`Creating new template for user ${auth0_user_id}`);

    // Validate style variables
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

    // Validate category if provided
    if (createTemplateDto.categoryId) {
      const category = await this.templateRepository.findTemplateCategoryById(
        createTemplateDto.categoryId,
      );
      if (!category) {
        throw new NotFoundException(
          `Category with ID ${createTemplateDto.categoryId} not found`,
        );
      }
    }

    try {
      const template = await this.templateRepository.createTemplate(
        auth0_user_id,
        createTemplateDto,
      );
      this.logger.log(`Created template with ID: ${template.id}`);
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
    categoryId?: string,
    isPublic?: boolean,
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
          categoryId,
          isPublic,
        );

      return {
        data: templates.map((template) => this.mapTemplateToDto(template)),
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
    if (
      updateTemplateDto.style_variables &&
      !this.styleGenerationService.isValidStyleVariables(
        updateTemplateDto.style_variables,
      )
    ) {
      throw new BadRequestException('Invalid style variables structure');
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

    // Validate category if provided
    if (updateTemplateDto.categoryId) {
      const category = await this.templateRepository.findTemplateCategoryById(
        updateTemplateDto.categoryId,
      );
      if (!category) {
        throw new NotFoundException(
          `Category with ID ${updateTemplateDto.categoryId} not found`,
        );
      }
    }

    try {
      const template = await this.templateRepository.updateTemplate(
        templateId,
        auth0_user_id,
        updateTemplateDto,
      );
      this.logger.log(`Updated template with ID: ${template.id}`);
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
      await this.templateRepository.deleteTemplate(templateId, auth0_user_id);
      this.logger.log(`Deleted template with ID: ${templateId}`);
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
      const template = await this.templateRepository.duplicateTemplate(
        templateId,
        auth0_user_id,
        newName,
      );
      this.logger.log(`Duplicated template with new ID: ${template.id}`);
      return this.mapTemplateToDto(template);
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

  // Template Category operations
  async createTemplateCategory(
    createCategoryDto: CreateTemplateCategoryDto,
  ): Promise<TemplateCategoryDto> {
    this.logger.log(
      `Creating new template category: ${createCategoryDto.name}`,
    );

    try {
      const category =
        await this.templateRepository.createTemplateCategory(createCategoryDto);
      this.logger.log(`Created category with ID: ${category.id}`);
      return this.mapCategoryToDto(category);
    } catch (error) {
      this.logger.error(`Error creating category: ${(error as Error).message}`);
      throw new BadRequestException('Failed to create template category');
    }
  }

  async getTemplateCategories(): Promise<TemplateCategoryDto[]> {
    this.logger.log('Fetching all template categories');

    try {
      const categories =
        await this.templateRepository.findAllTemplateCategories();
      return categories.map((category) => this.mapCategoryToDto(category));
    } catch (error) {
      this.logger.error(
        `Error fetching categories: ${(error as Error).message}`,
      );
      throw new BadRequestException('Failed to fetch template categories');
    }
  }

  async getTemplateCategoryById(
    categoryId: string,
  ): Promise<TemplateCategoryDto> {
    this.logger.log(`Fetching category with ID: ${categoryId}`);

    try {
      const category =
        await this.templateRepository.findTemplateCategoryById(categoryId);
      if (!category) {
        throw new NotFoundException(`Category with ID ${categoryId} not found`);
      }
      return this.mapCategoryToDto(category);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(`Error fetching category: ${(error as Error).message}`);
      throw new BadRequestException('Failed to fetch template category');
    }
  }

  // Private helper methods
  private mapTemplateToDto(template: Template): DetailedTemplateDto {
    return {
      id: template.id,
      name: template.name,
      description: template.description,
      html_template: template.html_template,
      style_variables: template.style_variables as unknown as Record<
        string,
        unknown
      >,
      base_css: template.base_css,
      preview_image_url: template.preview_image_url,
      required_tier: template.required_tier,
      created_at: template.created_at,
      updated_at: template.updated_at,
      categoryId: template.categoryId,
      auth0_user_id: template.auth0_user_id,
      is_public: template.is_public,
    };
  }

  private mapCategoryToDto(category: TemplateCategory): TemplateCategoryDto {
    return {
      id: category.id,
      name: category.name,
      description: category.description,
      sort_order: category.sort_order,
      created_at: category.created_at,
      updated_at: category.updated_at,
    };
  }

  async updateTemplateCategory(
    categoryId: string,
    updateData: Partial<CreateTemplateCategoryDto>,
  ): Promise<TemplateCategoryDto> {
    this.logger.log(`Updating template category: ${categoryId}`);

    try {
      const category = await this.templateRepository.updateTemplateCategory(
        categoryId,
        updateData,
      );
      return this.mapCategoryToDto(category);
    } catch (error) {
      this.logger.error(`Error updating category: ${(error as Error).message}`);
      throw new BadRequestException('Failed to update template category');
    }
  }

  async deleteTemplateCategory(categoryId: string): Promise<void> {
    this.logger.log(`Deleting template category: ${categoryId}`);

    try {
      await this.templateRepository.deleteTemplateCategory(categoryId);
      this.logger.log(`Deleted category with ID: ${categoryId}`);
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes('contains templates')
      ) {
        throw new BadRequestException(
          'Cannot delete category that contains templates',
        );
      }
      this.logger.error(`Error deleting category: ${(error as Error).message}`);
      throw new BadRequestException('Failed to delete template category');
    }
  }
}
