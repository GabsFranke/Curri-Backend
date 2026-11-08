import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Template, TemplateStyle, Prisma } from '@prisma/client';
import { CreateTemplateInput, UpdateTemplateDto } from '../dto/template.dto';
import { CV_SECTION_KEYS } from '../cv-fields';
import { hasPhotoSpot } from '../template-binder';
import {
  groupWhere,
  searchWhere,
  templateOrderBy,
  type TemplateSort,
} from '../template-groups';

/** What the list needs of a template: no HTML, CSS, style variables or owner. */
const TEMPLATE_LIST_SELECT = {
  id: true,
  name: true,
  description: true,
  auth0_user_id: true,
  is_public: true,
  has_photo_spot: true,
  preview_image_url: true,
  preview_pages: true,
  check_report: true,
  created_at: true,
  updated_at: true,
  styleRelations: {
    select: { style_id: true, style: { select: { id: true, name: true } } },
    orderBy: [{ style: { sort_order: 'asc' } }, { style: { name: 'asc' } }],
  },
} satisfies Prisma.TemplateSelect;

export type TemplateListRow = Prisma.TemplateGetPayload<{
  select: typeof TEMPLATE_LIST_SELECT;
}>;

@Injectable()
export class TemplateRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Generates a default layout HTML with all required section placeholders
   */
  private generateDefaultLayout(): string {
    // cv-container: the editor puts the page margins and page breaks on it
    let layout = '<div class="cv-container">\n';
    for (const section of CV_SECTION_KEYS) {
      layout += `  {{#> section "${section}"}}{{/section}}\n`;
    }
    layout += '</div>';

    return layout;
  }

  async createTemplate(
    auth0_user_id: string | null,
    createTemplateDto: CreateTemplateInput,
  ): Promise<Template> {
    const layoutHtml =
      createTemplateDto.layout_html || this.generateDefaultLayout();
    const sections = createTemplateDto.sections || {};
    const createData: Prisma.TemplateCreateInput = {
      name: createTemplateDto.name,
      description: createTemplateDto.description || null,
      style_variables:
        createTemplateDto.style_variables as unknown as Prisma.JsonObject,
      // Layout layer
      layout_html: layoutHtml,
      // Section layer
      sections,
      has_photo_spot: hasPhotoSpot(layoutHtml, sections),
      // Global CSS layer
      global_css: createTemplateDto.global_css || '',
      // Section CSS layer
      section_css: createTemplateDto.section_css || {},
      // preview_image_url is not taken: only the template's thumbnail code writes it
      // A template is born private: only seeds make one public
      is_public: false,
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
    group?: string,
    q?: string,
    options: { sort?: TemplateSort; photo?: boolean } = {},
  ): Promise<{ templates: TemplateListRow[]; total: number }> {
    const skip = (page - 1) * limit;

    const filters: Prisma.TemplateWhereInput[] = [
      groupWhere(group, auth0_user_id),
    ];

    if (styleIds && styleIds.length > 0) {
      filters.push({
        styleRelations: { some: { style_id: { in: styleIds } } },
      });
    }

    if (isPublic !== undefined) {
      filters.push({ is_public: isPublic });
    }

    if (q) {
      filters.push(searchWhere(q));
    }

    if (options.photo) {
      filters.push({ has_photo_spot: true });
    }

    const where: Prisma.TemplateWhereInput = { AND: filters };

    const [templates, total] = await this.prisma.$transaction([
      this.prisma.template.findMany({
        where,
        skip,
        take: limit,
        orderBy: templateOrderBy(options.sort),
        select: TEMPLATE_LIST_SELECT,
      }),
      this.prisma.template.count({ where }),
    ]);

    return { templates, total };
  }

  /**
   * The styles on the templates the caller can see (their own and the public
   * ones), most used first: the choices of the gallery's style filter.
   */
  async findStylesInUse(
    auth0_user_id: string,
  ): Promise<{ id: string; name: string; count: number }[]> {
    const counts = await this.prisma.templateStyleRelation.groupBy({
      by: ['style_id'],
      where: {
        template: { OR: [{ auth0_user_id }, { is_public: true }] },
      },
      _count: { _all: true },
    });
    const styles = await this.prisma.templateStyle.findMany({
      where: { id: { in: counts.map((c) => c.style_id) } },
      select: { id: true, name: true },
    });
    const names = new Map(styles.map((s) => [s.id, s.name]));
    return counts
      .map((c) => ({
        id: c.style_id,
        name: names.get(c.style_id) ?? c.style_id,
        count: c._count._all,
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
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
    // Content goes through the layout, section and css services, which validate
    // it; is_public and preview_image_url are never taken from a request.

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
      // A copy without its scene would print empty 3D spots
      scene_js: originalTemplate.scene_js,
      has_photo_spot: originalTemplate.has_photo_spot,
      // No preview yet: the service copies the original's file to the copy's own path
      preview_image_url: null,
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
}
