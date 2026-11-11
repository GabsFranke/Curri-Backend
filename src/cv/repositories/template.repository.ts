import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Template, TemplateStyle, Prisma } from '@prisma/client';
import {
  CreateTemplateInput,
  TemplateRowDto,
  UpdateTemplateDto,
} from '../dto/template.dto';
import { CV_SECTION_KEYS } from '../cv-fields';
import { hasPhotoSpot } from '../template-binder';
import {
  WITHOUT_PHOTO_GROUP,
  WITH_PHOTO_GROUP,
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

/**
 * The order of a sort for the row query, the same as {@link templateOrderBy}
 * (the id breaks ties) so a row's first templates are the first of its group.
 * Fixed fragments: the order never comes from request text.
 */
const ROW_ORDER_SQL: Record<TemplateSort, Prisma.Sql> = {
  newest: Prisma.sql`t.created_at DESC, t.id ASC`,
  oldest: Prisma.sql`t.created_at ASC, t.id ASC`,
  name_asc: Prisma.sql`t.name ASC, t.id ASC`,
  name_desc: Prisma.sql`t.name DESC, t.id ASC`,
};

export interface TemplateRowsOptions {
  offset: number;
  rows: number;
  cards: number;
  sort: TemplateSort;
  /** Count only templates with a photo spot. */
  photo: boolean;
  /** Narrow to these styles (the rows of by=style, the templates of by=photo). */
  styleIds?: string[];
}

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
   * A batch of the gallery's rows over the public templates: one row per
   * style (biggest first, then by name), or with and without photo. Each row
   * has its first `cards` templates in the order of `sort`, the same as the
   * first page of that row's group in {@link findTemplatesForUser}. Three
   * queries at most, whatever the number of rows or templates.
   */
  async findTemplateRows(
    by: 'style' | 'photo',
    options: TemplateRowsOptions,
  ): Promise<{
    rows: TemplateRowDto[];
    templates: TemplateListRow[];
    totalRows: number;
  }> {
    return by === 'style'
      ? this.findStyleRows(options)
      : this.findPhotoRows(options);
  }

  private async findStyleRows(options: TemplateRowsOptions): Promise<{
    rows: TemplateRowDto[];
    templates: TemplateListRow[];
    totalRows: number;
  }> {
    const { offset, rows, cards, sort, photo, styleIds } = options;
    const matching = Prisma.sql`t.is_public = true
      ${photo ? Prisma.sql`AND t.has_photo_spot = true` : Prisma.empty}`;
    const onlyStyles = styleIds?.length
      ? Prisma.sql`AND r.style_id IN (${Prisma.join(styleIds)})`
      : Prisma.empty;

    // Every style's count (at most ~100 styles): gives the order and the number of rows
    const counts = await this.prisma.$queryRaw<
      { style_id: string; label: string; total: number }[]
    >(Prisma.sql`
      SELECT r.style_id AS style_id, s.name AS label, COUNT(*)::int AS total
      FROM user_content.template_style_relations r
      JOIN user_content.templates t ON t.id = r.template_id
      JOIN user_content."TemplateStyle" s ON s.id = r.style_id
      WHERE ${matching} ${onlyStyles}
      GROUP BY r.style_id, s.name
      ORDER BY total DESC, s.name ASC, r.style_id ASC
    `);
    const batch = counts.slice(offset, offset + rows);
    if (batch.length === 0) {
      return { rows: [], templates: [], totalRows: counts.length };
    }

    // The first `cards` templates of each style of the batch, in one query
    const firsts = await this.prisma.$queryRaw<
      { style_id: string; id: string }[]
    >(Prisma.sql`
      SELECT ranked.style_id AS style_id, ranked.id AS id
      FROM (
        SELECT r.style_id AS style_id, t.id AS id,
          ROW_NUMBER() OVER (PARTITION BY r.style_id ORDER BY ${ROW_ORDER_SQL[sort]}) AS n
        FROM user_content.template_style_relations r
        JOIN user_content.templates t ON t.id = r.template_id
        WHERE ${matching}
          AND r.style_id IN (${Prisma.join(batch.map((b) => b.style_id))})
      ) ranked
      WHERE ranked.n <= ${cards}
      ORDER BY ranked.style_id ASC, ranked.n ASC
    `);
    const idsByStyle = new Map<string, string[]>();
    for (const { style_id, id } of firsts) {
      const ids = idsByStyle.get(style_id) ?? [];
      ids.push(id);
      idsByStyle.set(style_id, ids);
    }

    const resultRows = batch.map((b) => ({
      group: b.style_id,
      label: b.label,
      total: b.total,
      templateIds: idsByStyle.get(b.style_id) ?? [],
    }));
    const templates = await this.findListRowsInOrder(
      resultRows.flatMap((row) => row.templateIds),
    );
    return { rows: resultRows, templates, totalRows: counts.length };
  }

  private async findPhotoRows(options: TemplateRowsOptions): Promise<{
    rows: TemplateRowDto[];
    templates: TemplateListRow[];
    totalRows: number;
  }> {
    const { offset, rows, cards, sort, photo, styleIds } = options;
    const where: Prisma.TemplateWhereInput = {
      is_public: true,
      ...(photo ? { has_photo_spot: true } : {}),
      ...(styleIds?.length
        ? { styleRelations: { some: { style_id: { in: styleIds } } } }
        : {}),
    };
    const counts = await this.prisma.template.groupBy({
      by: ['has_photo_spot'],
      where,
      _count: { _all: true },
    });
    const totalOf = (hasPhotoSpot: boolean) =>
      counts.find((c) => c.has_photo_spot === hasPhotoSpot)?._count._all ?? 0;
    const all = [
      { group: WITH_PHOTO_GROUP, label: 'With photo', spot: true },
      { group: WITHOUT_PHOTO_GROUP, label: 'Without photo', spot: false },
    ]
      .map((row) => ({ ...row, total: totalOf(row.spot) }))
      .filter((row) => row.total > 0);
    const batch = all.slice(offset, offset + rows);

    const firsts = await Promise.all(
      batch.map((row) =>
        this.prisma.template.findMany({
          where: { ...where, has_photo_spot: row.spot },
          take: cards,
          orderBy: templateOrderBy(sort),
          select: TEMPLATE_LIST_SELECT,
        }),
      ),
    );
    const seen = new Set<string>();
    const templates: TemplateListRow[] = [];
    for (const template of firsts.flat()) {
      if (!seen.has(template.id)) {
        seen.add(template.id);
        templates.push(template);
      }
    }
    return {
      rows: batch.map((row, i) => ({
        group: row.group,
        label: row.label,
        total: row.total,
        templateIds: firsts[i].map((t) => t.id),
      })),
      templates,
      totalRows: all.length,
    };
  }

  /** The list rows of these ids, each once, in the order of their first appearance in `ids`. */
  private async findListRowsInOrder(ids: string[]): Promise<TemplateListRow[]> {
    const unique = [...new Set(ids)];
    const found = await this.prisma.template.findMany({
      where: { id: { in: unique } },
      select: TEMPLATE_LIST_SELECT,
    });
    const byId = new Map(found.map((t) => [t.id, t]));
    return unique.flatMap((id) => {
      const template = byId.get(id);
      return template ? [template] : [];
    });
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

  /**
   * The templates the caller's CVs use (any status), most used first: by the
   * number of CVs, then by the latest edit of one of them, then by id. Only
   * templates the caller may read count, so another user's private template
   * never shows and never takes a place of the `limit`.
   */
  async findMostUsedTemplates(
    auth0_user_id: string,
    limit: number,
  ): Promise<{ template: TemplateListRow; cv_count: number }[]> {
    const groups = await this.prisma.cvMetadata.groupBy({
      by: ['template_id'],
      where: {
        auth0_user_id,
        template: { OR: [{ auth0_user_id }, { is_public: true }] },
      },
      _count: { _all: true },
      _max: { updated_at: true },
    });
    const top = groups
      .sort(
        (a, b) =>
          b._count._all - a._count._all ||
          (b._max.updated_at?.getTime() ?? 0) -
            (a._max.updated_at?.getTime() ?? 0) ||
          (a.template_id < b.template_id ? -1 : 1),
      )
      .slice(0, limit);
    const templates = await this.prisma.template.findMany({
      where: { id: { in: top.map((g) => g.template_id) } },
      select: TEMPLATE_LIST_SELECT,
    });
    const byId = new Map(templates.map((t) => [t.id, t]));
    return top.flatMap((g) => {
      const template = byId.get(g.template_id);
      return template ? [{ template, cv_count: g._count._all }] : [];
    });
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
