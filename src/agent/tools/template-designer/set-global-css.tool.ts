import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateCssService } from '../../../cv/template-css.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  SetGlobalCssDtoSchema,
  SetGlobalCssDto,
} from './dto/set-global-css.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';
import { BadRequestException } from '@nestjs/common';

export class SetGlobalCssTool extends BaseTemplateDesignerTool {
  private templateCssService: TemplateCssService;

  constructor(
    templatesService: TemplatesService,
    templateCssService: TemplateCssService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'set_global_css',
      description:
        'Use this tool to set the global CSS for a template. Global CSS applies to the overall template structure and layout. All themeable values (colors, sizes) must use CSS variables. Hardcoded values will be rejected.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: SetGlobalCssDtoSchema,
    });

    this.templateCssService = templateCssService;
  }

  protected async executeOperation(args: SetGlobalCssDto): Promise<{
    template_id: string;
    message: string;
    uiAction: import('../../dto/ui-action.dto').UiActionDto;
  }> {
    const { template_id, css } = args;

    // Set the global CSS (this will validate and store)
    const result = await this.templateCssService.setGlobalCss(
      template_id,
      css,
      this.auth0UserId,
    );

    // Check if validation failed
    if (!result.success) {
      const formattedErrors = (result.errors || [])
        .map((error, index) => `${index + 1}. ${error}`)
        .join('\n');
      const errorMessage = `Global CSS validation failed.\n\nErrors:\n${formattedErrors}\n\nFix these issues and try again. Remember: all themeable values must use CSS variables from style_variables.`;
      throw new BadRequestException(errorMessage);
    }

    // Get template name for response
    const template = await this.templatesService.getTemplateById(template_id);

    const uiAction = createUiAction('TEMPLATE_UPDATED', {
      templateId: template.id,
    });

    // Include warnings if any
    const warningMessage = result.warnings?.length
      ? `\n\nWarnings:\n${result.warnings.map((w, i) => `${i + 1}. ${w}`).join('\n')}`
      : '';

    return {
      template_id: template.id,
      message: `Successfully set global CSS for template "${template.name}". The CSS has been validated and saved.${warningMessage}`,
      uiAction,
    };
  }
}
