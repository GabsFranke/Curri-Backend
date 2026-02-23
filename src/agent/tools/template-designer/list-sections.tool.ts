import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateSectionService } from '../../../cv/template-section.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  ListSectionsDtoSchema,
  ListSectionsDto,
} from './dto/list-sections.dto';
import { ForbiddenException } from '@nestjs/common';

export class ListSectionsTool extends BaseTemplateDesignerTool {
  private templateSectionService: TemplateSectionService;

  constructor(
    templatesService: TemplatesService,
    templateSectionService: TemplateSectionService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'list_sections',
      description:
        'Use this tool to list all sections in a template with their status. Returns information about which sections are filled (have content), which have custom CSS, and their type (array or singleton). This is useful for understanding the current state of a template.',
      schema: ListSectionsDtoSchema,
    });

    this.templateSectionService = templateSectionService;
  }

  protected async executeOperation(args: ListSectionsDto): Promise<{
    template_id: string;
    template_name: string;
    sections: unknown[];
    summary: { total: number; filled: number; empty: number };
    message: string;
  }> {
    const { template_id } = args;

    // Verify user has access to the template
    const template = await this.templatesService.getTemplateById(template_id);
    if (!template.is_public && template.auth0_user_id !== this.auth0UserId) {
      throw new ForbiddenException('Template not found or access denied.');
    }

    // Get section statuses
    const sections =
      await this.templateSectionService.listSections(template_id);

    // Count filled sections
    const filledCount = sections.filter((s) => s.filled).length;
    const totalCount = sections.length;

    return {
      template_id: template.id,
      template_name: template.name,
      sections,
      summary: {
        total: totalCount,
        filled: filledCount,
        empty: totalCount - filledCount,
      },
      message: `Template "${template.name}" has ${filledCount} of ${totalCount} sections filled.`,
    };
  }
}
