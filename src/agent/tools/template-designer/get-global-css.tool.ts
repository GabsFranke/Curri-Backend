import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateCssService } from '../../../cv/template-css.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  GetGlobalCssDtoSchema,
  GetGlobalCssDto,
} from './dto/get-global-css.dto';
import { ForbiddenException } from '@nestjs/common';

export class GetGlobalCssTool extends BaseTemplateDesignerTool {
  private templateCssService: TemplateCssService;

  constructor(
    templatesService: TemplatesService,
    templateCssService: TemplateCssService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'get_global_css',
      description:
        'Use this tool to retrieve the global CSS for a template. Global CSS applies to the overall template structure and layout. It should use CSS variables for all themeable values.',
      schema: GetGlobalCssDtoSchema,
    });

    this.templateCssService = templateCssService;
  }

  protected async executeOperation(args: GetGlobalCssDto): Promise<{
    template_id: string;
    global_css: string;
    message: string;
  }> {
    const { template_id } = args;

    // Verify user has access to the template
    const template = await this.templatesService.getTemplateById(template_id);
    if (!template.is_public && template.auth0_user_id !== this.auth0UserId) {
      throw new ForbiddenException('Template not found or access denied.');
    }

    // Get the global CSS
    const globalCss = await this.templateCssService.getGlobalCss(
      template_id,
      this.auth0UserId,
    );

    return {
      template_id: template.id,
      global_css: globalCss,
      message: `Successfully retrieved global CSS for template "${template.name}".`,
    };
  }
}
