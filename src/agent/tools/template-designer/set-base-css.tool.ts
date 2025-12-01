import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { TemplateValidationService } from '../../../cv/template-validation.service';
import { SetBaseCssDtoSchema, SetBaseCssDto } from './dto/set-base-css.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';

import { BadRequestException } from '@nestjs/common';

export class SetBaseCssTool extends BaseTemplateDesignerTool {
  constructor(
    templatesService: TemplatesService,
    auth0UserId: string,
    private readonly templateValidationService: TemplateValidationService,
  ) {
    super(templatesService, auth0UserId, {
      name: 'set_base_css',
      description:
        'Use this tool to provide the CSS rules that apply the theme. The CSS must use CSS variables for all theme-related properties and not contain hardcoded values.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: SetBaseCssDtoSchema,
    });
  }

  protected async executeOperation(args: SetBaseCssDto): Promise<string> {
    // First, we need to get the current template to access its style variables for validation
    const currentTemplate = await this.templatesService.getTemplateById(
      args.template_id,
    );

    // Validate the base CSS
    const validation = this.templateValidationService.validateBaseCss(
      args.base_css,
      currentTemplate.style_variables as unknown as Record<string, unknown>,
    );

    if (!validation.isValid) {
      throw new BadRequestException(
        `Base CSS validation failed: ${validation.errors.join(', ')}`,
      );
    }

    // Update the template with the base CSS
    const result = await this.templatesService.updateTemplate(
      args.template_id,
      this.auth0UserId,
      {
        base_css: args.base_css,
      },
    );

    const uiAction = createUiAction('TEMPLATE_UPDATED', {
      templateId: result.id,
    });

    return JSON.stringify({
      template_id: result.id,
      message: `Successfully set base CSS for template "${result.name}". The CSS has been validated and saved.`,
      uiAction,
    });
  }
}
