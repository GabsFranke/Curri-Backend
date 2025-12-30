import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Template, TemplateStyle, Prisma } from '@prisma/client';
import {
  CreateTemplateDto,
  UpdateTemplateDto,
  CreateTemplateStyleDto,
} from '../dto/template.dto';

@Injectable()
export class TemplateRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Generates a default layout HTML with all required section placeholders
   */
  private generateDefaultLayout(): string {
    const REQUIRED_SECTIONS = [
      'header',
      'summary',
      'experience',
      'education',
      'projects',
      'skills',
      'certifications',
      'awards',
      'publications',
      'volunteer_experience',
      'languages',
    ];

    let layout = '<div class="cv">\n';
    for (const section of REQUIRED_SECTIONS) {
      layout += `  {{#> section "${section}"}}{{/section}}\n`;
    }
    layout += '</div>';

    return layout;
  }

  async createTemplate(
    auth0_user_id: string | null,
    createTemplateDto: CreateTemplateDto,
  ): Promise<Template> {
    const createData: Prisma.TemplateCreateInput = {
      name: createTemplateDto.name,
      description: createTemplateDto.description || null,
      style_variables:
        createTemplateDto.style_variables as unknown as Prisma.JsonObject,
      // Layout layer
      layout_html:
        createTemplateDto.layout_html || this.generateDefaultLayout(),
      // Section layer
      sections: (createTemplateDto.sections ||
        {}) as unknown as Prisma.JsonObject,
      // Global CSS layer
      global_css: createTemplateDto.global_css || '',
      // Section CSS layer
      section_css: (createTemplateDto.section_css ||
        {}) as unknown as Prisma.JsonObject,
      // DEPRECATED: Legacy fields for backward compatibility
      base_css: createTemplateDto.base_css || '',
      html_template: createTemplateDto.html_template || '',
      preview_image_url: createTemplateDto.preview_image_url || null,
      is_public: createTemplateDto.is_public || false,
    };

    if (auth0_user_id) {
      createData.user = { connect: { auth0_user_id } };
    }

    if (createTemplateDto.styleIds && createTemplateDto.styleIds.length > 0) {
      createData.styleRelations = {
        create: createTemplateDto.styleIds.map((styleId) => ({
          style: { connect: { id: styleId } },
        })),
      };
    }

    return this.prisma.template.create({
      data: createData,
    });
  }

  async findTemplateById(id: string): Promise<Template | null> {
    return this.prisma.template.findUnique({
      where: { id },
      include: {
        styleRelations: {
          include: {
            style: true,
          },
        },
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
        styleRelations: {
          include: {
            style: true,
          },
        },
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
    isPublic?: boolean,
    styleIds?: string[],
  ): Promise<{
    templates: (Template & {
      styleRelations?: Array<{ style_id: string; style: TemplateStyle }>;
    })[];
    total: number;
  }> {
    const skip = (page - 1) * limit;

    const where: Prisma.TemplateWhereInput = {
      OR: [{ auth0_user_id }, { is_public: true }],
    };

    if (styleIds && styleIds.length > 0) {
      where.styleRelations = {
        some: {
          style_id: {
            in: styleIds,
          },
        },
      };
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
          styleRelations: {
            include: {
              style: true,
            },
          },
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
      throw new ForbiddenException('Template not found or access denied');
    }

    const updateData: Prisma.TemplateUpdateInput = {};

    if (updateTemplateDto.name !== undefined)
      updateData.name = updateTemplateDto.name;
    if (updateTemplateDto.description !== undefined)
      updateData.description = updateTemplateDto.description;
    if (updateTemplateDto.styleIds !== undefined) {
      // First, remove all existing style relations
      if (updateTemplateDto.styleIds.length === 0) {
        updateData.styleRelations = {
          deleteMany: {},
        };
      } else {
        // Remove existing relations and add new ones
        updateData.styleRelations = {
          deleteMany: {},
          create: updateTemplateDto.styleIds.map((styleId: string) => ({
            style: { connect: { id: styleId } },
          })),
        };
      }
    }
    if (updateTemplateDto.style_variables !== undefined) {
      updateData.style_variables =
        updateTemplateDto.style_variables as unknown as Prisma.JsonObject;
    }
    // DEPRECATED: Legacy fields for backward compatibility
    if (updateTemplateDto.base_css !== undefined)
      updateData.base_css = updateTemplateDto.base_css;
    if (updateTemplateDto.html_template !== undefined)
      updateData.html_template = updateTemplateDto.html_template;
    if (updateTemplateDto.preview_image_url !== undefined)
      updateData.preview_image_url = updateTemplateDto.preview_image_url;
    if (updateTemplateDto.is_public !== undefined)
      updateData.is_public = updateTemplateDto.is_public;

    return this.prisma.template.update({
      where: { id },
      data: updateData,
      include: {
        styleRelations: {
          include: {
            style: true,
          },
        },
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
      throw new ForbiddenException('Template not found or access denied');
    }

    // Check if template is being used by any CVs
    const cvCount = await this.prisma.cvMetadata.count({
      where: { template_id: id },
    });

    if (cvCount > 0) {
      throw new ConflictException(
        'Cannot delete template that is being used by CVs',
      );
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
    const originalTemplate = await this.prisma.template.findFirst({
      where: {
        id,
        OR: [{ auth0_user_id }, { is_public: true }],
      },
      include: {
        styleRelations: {
          include: {
            style: true,
          },
        },
      },
    });

    if (!originalTemplate) {
      throw new ForbiddenException('Template not found or access denied');
    }

    const duplicateData: Prisma.TemplateCreateInput = {
      name: newName || `${originalTemplate.name} (Copy)`,
      description: originalTemplate.description,
      style_variables:
        originalTemplate.style_variables as unknown as Prisma.JsonObject,
      // Copy new architecture fields
      layout_html: originalTemplate.layout_html,
      sections: originalTemplate.sections as unknown as Prisma.JsonObject,
      global_css: originalTemplate.global_css,
      section_css: originalTemplate.section_css as unknown as Prisma.JsonObject,
      // DEPRECATED: Legacy fields for backward compatibility
      base_css: originalTemplate.base_css,
      html_template: originalTemplate.html_template,
      preview_image_url: originalTemplate.preview_image_url,
      is_public: false, // Copies are private by default
    };

    // Connect to user
    if (auth0_user_id) {
      duplicateData.user = { connect: { auth0_user_id } };
    }

    // Connect to styles if original had any
    if (
      originalTemplate.styleRelations &&
      originalTemplate.styleRelations.length > 0
    ) {
      duplicateData.styleRelations = {
        create: originalTemplate.styleRelations.map((relation) => ({
          style: { connect: { id: relation.style.id } },
        })),
      };
    }

    const newTemplate = await this.prisma.template.create({
      data: duplicateData,
    });

    // Fetch the created template with auth0_user_id populated
    const templateWithUser = await this.prisma.template.findUnique({
      where: { id: newTemplate.id },
    });

    if (!templateWithUser) {
      throw new Error('Failed to retrieve created template');
    }

    return templateWithUser;
  }

  // Template Style methods
  async createTemplateStyle(
    createStyleDto: CreateTemplateStyleDto,
  ): Promise<TemplateStyle> {
    return this.prisma.templateStyle.create({
      data: {
        name: createStyleDto.name,
        description: createStyleDto.description || null,
        sort_order: createStyleDto.sort_order || 0,
      },
    });
  }

  async findAllTemplateStyles(): Promise<TemplateStyle[]> {
    return this.prisma.templateStyle.findMany({
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    });
  }

  async findTopTemplateStyles(limit: number): Promise<TemplateStyle[]> {
    return this.prisma.templateStyle.findMany({
      take: limit,
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    });
  }

  async findTemplateStyleById(id: string): Promise<TemplateStyle | null> {
    return this.prisma.templateStyle.findUnique({
      where: { id },
      include: {
        templateRelations: {
          include: {
            template: {
              select: {
                id: true,
                name: true,
                preview_image_url: true,
              },
            },
          },
        },
      },
    });
  }

  async updateTemplateStyle(
    id: string,
    updateData: Partial<CreateTemplateStyleDto>,
  ): Promise<TemplateStyle> {
    return this.prisma.templateStyle.update({
      where: { id },
      data: updateData,
    });
  }

  async deleteTemplateStyle(id: string): Promise<void> {
    // Check if style has templates
    const templateCount = await this.prisma.templateStyleRelation.count({
      where: { style_id: id },
    });

    if (templateCount > 0) {
      throw new ConflictException(
        'Cannot delete style that contains templates',
      );
    }

    await this.prisma.templateStyle.delete({
      where: { id },
    });
  }
}
