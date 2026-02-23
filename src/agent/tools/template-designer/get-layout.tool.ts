import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateLayoutService } from '../../../cv/template-layout.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { GetLayoutDtoSchema, GetLayoutDto } from './dto/get-layout.dto';
import { ForbiddenException } from '@nestjs/common';

export class GetLayoutTool extends BaseTemplateDesignerTool {
  private templateLayoutService: TemplateLayoutService;

  constructor(
    templatesService: TemplatesService,
    templateLayoutService: TemplateLayoutService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'get_layout',
      description:
        'Use this tool to retrieve the layout HTML for a template. The layout contains the structural container with section placeholders ({{#> section "name"}}{{/section}}) but no section content.',
      schema: GetLayoutDtoSchema,
    });

    this.templateLayoutService = templateLayoutService;
  }

  protected async executeOperation(args: GetLayoutDto): Promise<{
    template_id: string;
    layout_html: string;
    message: string;
  }> {
    const { template_id } = args;

    // Verify user has access to the template
    const template = await this.templatesService.getTemplateById(template_id);
    if (!template.is_public && template.auth0_user_id !== this.auth0UserId) {
      throw new ForbiddenException('Template not found or access denied.');
    }

    // Get the layout HTML
    const layoutHtml = await this.templateLayoutService.getLayout(template_id);

    return {
      template_id: template.id,
      layout_html: layoutHtml,
      message: `Successfully retrieved layout for template "${template.name}".`,
    };
  }
}
