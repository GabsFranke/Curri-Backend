import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateCssService } from '../../../cv/template-css.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  GetStyleVariablesDtoSchema,
  GetStyleVariablesDto,
} from './dto/get-style-variables.dto';
import { ForbiddenException } from '@nestjs/common';

export class GetStyleVariablesTool extends BaseTemplateDesignerTool {
  private templateCssService: TemplateCssService;

  constructor(
    templatesService: TemplatesService,
    templateCssService: TemplateCssService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'get_style_variables',
      description:
        'Use this tool to retrieve the style variables (theme tokens) for a template. Style variables define colors, typography, and layout values that are used throughout the template CSS.',
      schema: GetStyleVariablesDtoSchema,
    });

    this.templateCssService = templateCssService;
  }

  protected async executeOperation(args: GetStyleVariablesDto): Promise<{
    template_id: string;
    style_variables: unknown;
    message: string;
  }> {
    const { template_id } = args;

    // Verify user has access to the template
    const template = await this.templatesService.getTemplateById(template_id);
    if (!template.is_public && template.auth0_user_id !== this.auth0UserId) {
      throw new ForbiddenException('Template not found or access denied.');
    }

    // Get the style variables
    const styleVariables = await this.templateCssService.getStyleVariables(
      template_id,
      this.auth0UserId,
    );

    return {
      template_id: template.id,
      style_variables: styleVariables,
      message: `Successfully retrieved style variables for template "${template.name}".`,
    };
  }
}
