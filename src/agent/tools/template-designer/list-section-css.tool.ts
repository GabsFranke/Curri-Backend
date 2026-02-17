import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateCssService } from '../../../cv/template-css.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  ListSectionCssDtoSchema,
  ListSectionCssDto,
} from './dto/list-section-css.dto';
import { ForbiddenException } from '@nestjs/common';

export class ListSectionCssTool extends BaseTemplateDesignerTool {
  private templateCssService: TemplateCssService;

  constructor(
    templatesService: TemplatesService,
    templateCssService: TemplateCssService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'list_section_css',
      description:
        'Use this tool to list all sections that have custom CSS. Returns an array of section names that have non-empty CSS defined.',
      schema: ListSectionCssDtoSchema,
    });

    this.templateCssService = templateCssService;
  }

  protected async executeOperation(args: ListSectionCssDto): Promise<{
    template_id: string;
    sections: string[];
    count: number;
    message: string;
  }> {
    const { template_id } = args;

    // Verify user has access to the template
    const template = await this.templatesService.getTemplateById(template_id);
    if (!template.is_public && template.auth0_user_id !== this.auth0UserId) {
      throw new ForbiddenException('Template not found or access denied.');
    }

    // List sections with custom CSS
    const sectionsWithCss = await this.templateCssService.listSectionCss(
      template_id,
      this.auth0UserId,
    );

    return {
      template_id: template.id,
      sections: sectionsWithCss,
      count: sectionsWithCss.length,
      message: `Found ${sectionsWithCss.length} section(s) with custom CSS in template "${template.name}".`,
    };
  }
}
