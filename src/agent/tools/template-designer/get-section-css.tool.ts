import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateCssService } from '../../../cv/template-css.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  GetSectionCssDtoSchema,
  GetSectionCssDto,
} from './dto/get-section-css.dto';
import { ForbiddenException } from '@nestjs/common';

export class GetSectionCssTool extends BaseTemplateDesignerTool {
  private templateCssService: TemplateCssService;

  constructor(
    templatesService: TemplatesService,
    templateCssService: TemplateCssService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'get_section_css',
      description:
        'Use this tool to retrieve the CSS for a specific section. Section CSS is scoped to that section and applies only to its content. Returns an empty string if no custom CSS is set for the section.',
      schema: GetSectionCssDtoSchema,
    });

    this.templateCssService = templateCssService;
  }

  protected async executeOperation(args: GetSectionCssDto): Promise<{
    template_id: string;
    section_name: string;
    css: string;
    message: string;
  }> {
    const { template_id, section_name } = args;

    // Verify user has access to the template
    const template = await this.templatesService.getTemplateById(template_id);
    if (!template.is_public && template.auth0_user_id !== this.auth0UserId) {
      throw new ForbiddenException('Template not found or access denied.');
    }

    // Get the section CSS
    const sectionCss = await this.templateCssService.getSectionCss(
      template_id,
      section_name,
      this.auth0UserId,
    );

    return {
      template_id: template.id,
      section_name,
      css: sectionCss,
      message: `Successfully retrieved CSS for section "${section_name}" in template "${template.name}".`,
    };
  }
}
