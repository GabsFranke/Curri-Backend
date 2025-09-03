import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Template, TemplateCategory, Prisma } from '@prisma/client';
import {
  CreateTemplateDto,
  UpdateTemplateDto,
  CreateTemplateCategoryDto,
} from '../dto/template.dto';

@Injectable()
export class TemplateRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createTemplate(
    auth0_user_id: string | null,
    createTemplateDto: CreateTemplateDto,
  ): Promise<Template> {
    const createData: Prisma.TemplateCreateInput = {
      name: createTemplateDto.name,
      description: createTemplateDto.description || null,
      style_variables:
        createTemplateDto.style_variables as unknown as Prisma.JsonObject,
      base_css: createTemplateDto.base_css,
      html_template: createTemplateDto.html_template,
      preview_image_url: createTemplateDto.preview_image_url || null,
      required_tier: createTemplateDto.required_tier,
      is_public: createTemplateDto.is_public || false,
    };

    if (auth0_user_id) {
      createData.user = { connect: { auth0_user_id } };
    }

    if (createTemplateDto.categoryId) {
      createData.category = { connect: { id: createTemplateDto.categoryId } };
    }

    return this.prisma.template.create({
      data: createData,
    });
  }

  async findTemplateById(id: string): Promise<Template | null> {
    return this.prisma.template.findUnique({
      where: { id },
      include: {
        category: true,
        user: {
          select: {
            auth0_user_id: true,
            email: true,
          },
        },
      },
    });
  }

  async findTemplateByIdForUser(
    id: string,
    auth0_user_id: string,
  ): Promise<Template | null> {
    return this.prisma.template.findFirst({
      where: {
        id,
        OR: [{ auth0_user_id }, { is_public: true }],
      },
      include: {
        category: true,
        user: {
          select: {
            auth0_user_id: true,
            email: true,
          },
        },
      },
    });
  }

  async findTemplatesForUser(
    auth0_user_id: string,
    page: number = 1,
    limit: number = 10,
    categoryId?: string,
    isPublic?: boolean,
  ): Promise<{ templates: Template[]; total: number }> {
    const skip = (page - 1) * limit;

    const where: Prisma.TemplateWhereInput = {
      OR: [{ auth0_user_id }, { is_public: true }],
    };

    if (categoryId) {
      where.categoryId = categoryId;
    }

    if (isPublic !== undefined) {
      where.is_public = isPublic;
    }

    const [templates, total] = await this.prisma.$transaction([
      this.prisma.template.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ created_at: 'desc' }],
        include: {
          category: true,
          user: {
            select: {
              auth0_user_id: true,
              email: true,
            },
          },
        },
      }),
      this.prisma.template.count({ where }),
    ]);

    return { templates, total };
  }

  async updateTemplate(
    id: string,
    auth0_user_id: string,
    updateTemplateDto: UpdateTemplateDto,
  ): Promise<Template> {
    // First check if user owns the template or if it's editable
    const existingTemplate = await this.prisma.template.findFirst({
      where: {
        id,
        auth0_user_id, // Only allow updates to user's own templates
      },
    });

    if (!existingTemplate) {
      throw new Error('Template not found or access denied');
    }

    const updateData: Prisma.TemplateUpdateInput = {};

    if (updateTemplateDto.name !== undefined)
      updateData.name = updateTemplateDto.name;
    if (updateTemplateDto.description !== undefined)
      updateData.description = updateTemplateDto.description;
    if (updateTemplateDto.categoryId !== undefined) {
      if (updateTemplateDto.categoryId === null) {
        updateData.category = { disconnect: true };
      } else {
        updateData.category = { connect: { id: updateTemplateDto.categoryId } };
      }
    }
    if (updateTemplateDto.style_variables !== undefined) {
      updateData.style_variables =
        updateTemplateDto.style_variables as unknown as Prisma.JsonObject;
    }
    if (updateTemplateDto.base_css !== undefined)
      updateData.base_css = updateTemplateDto.base_css;
    if (updateTemplateDto.html_template !== undefined)
      updateData.html_template = updateTemplateDto.html_template;
    if (updateTemplateDto.preview_image_url !== undefined)
      updateData.preview_image_url = updateTemplateDto.preview_image_url;
    if (updateTemplateDto.required_tier !== undefined)
      updateData.required_tier = updateTemplateDto.required_tier;
    if (updateTemplateDto.is_public !== undefined)
      updateData.is_public = updateTemplateDto.is_public;

    return this.prisma.template.update({
      where: { id },
      data: updateData,
      include: {
        category: true,
        user: {
          select: {
            auth0_user_id: true,
            email: true,
          },
        },
      },
    });
  }

  async deleteTemplate(id: string, auth0_user_id: string): Promise<void> {
    // Check if user owns the template
    const existingTemplate = await this.prisma.template.findFirst({
      where: {
        id,
        auth0_user_id, // Only allow deletion of user's own templates
      },
    });

    if (!existingTemplate) {
      throw new Error('Template not found or access denied');
    }

    // Check if template is being used by any CVs
    const cvCount = await this.prisma.cvMetadata.count({
      where: { template_id: id },
    });

    if (cvCount > 0) {
      throw new Error('Cannot delete template that is being used by CVs');
    }

    await this.prisma.template.delete({
      where: { id },
    });
  }

  async duplicateTemplate(
    id: string,
    auth0_user_id: string,
    newName?: string,
  ): Promise<Template> {
    const originalTemplate = await this.findTemplateByIdForUser(
      id,
      auth0_user_id,
    );

    if (!originalTemplate) {
      throw new Error('Template not found or access denied');
    }

    const duplicateData: Prisma.TemplateCreateInput = {
      name: newName || `${originalTemplate.name} (Copy)`,
      description: originalTemplate.description,
      style_variables:
        originalTemplate.style_variables as unknown as Prisma.JsonObject,
      base_css: originalTemplate.base_css,
      html_template: originalTemplate.html_template,
      preview_image_url: originalTemplate.preview_image_url,
      required_tier: originalTemplate.required_tier,
      is_public: false, // Copies are private by default
    };

    // Connect to user
    if (auth0_user_id) {
      duplicateData.user = { connect: { auth0_user_id } };
    }

    // Connect to category if original had one
    if (originalTemplate.categoryId) {
      duplicateData.category = { connect: { id: originalTemplate.categoryId } };
    }

    return this.prisma.template.create({
      data: duplicateData,
    });
  }

  // Template Category methods
  async createTemplateCategory(
    createCategoryDto: CreateTemplateCategoryDto,
  ): Promise<TemplateCategory> {
    return this.prisma.templateCategory.create({
      data: {
        name: createCategoryDto.name,
        description: createCategoryDto.description || null,
        sort_order: createCategoryDto.sort_order || 0,
      },
    });
  }

  async findAllTemplateCategories(): Promise<TemplateCategory[]> {
    return this.prisma.templateCategory.findMany({
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    });
  }

  async findTemplateCategoryById(id: string): Promise<TemplateCategory | null> {
    return this.prisma.templateCategory.findUnique({
      where: { id },
      include: {
        templates: {
          select: {
            id: true,
            name: true,
            preview_image_url: true,
          },
        },
      },
    });
  }

  async updateTemplateCategory(
    id: string,
    updateData: Partial<CreateTemplateCategoryDto>,
  ): Promise<TemplateCategory> {
    return this.prisma.templateCategory.update({
      where: { id },
      data: updateData,
    });
  }

  async deleteTemplateCategory(id: string): Promise<void> {
    // Check if category has templates
    const templateCount = await this.prisma.template.count({
      where: { categoryId: id },
    });

    if (templateCount > 0) {
      throw new Error('Cannot delete category that contains templates');
    }

    await this.prisma.templateCategory.delete({
      where: { id },
    });
  }
}
