import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { TemplateValidationService } from '../../../cv/template-validation.service';
import { StyleGenerationService } from '../../../cv/style-generation.service';
import { HandlebarsService } from '../../../cv/handlebars.service';
import {
  SetHtmlTemplateDtoSchema,
  SetHtmlTemplateDto,
} from './dto/set-html-template.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';

import { BadRequestException } from '@nestjs/common';

export class SetHtmlTemplateTool extends BaseTemplateDesignerTool {
  private templateValidationService: TemplateValidationService;
  private styleGenerationService: StyleGenerationService;
  private handlebarsService: HandlebarsService;

  constructor(templatesService: TemplatesService, auth0UserId: string) {
    super(templatesService, auth0UserId, {
      name: 'set_html_template',
      description:
        'Use this tool to provide the Handlebars-enabled HTML structure for the template. The HTML must include required sections and data attributes.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: SetHtmlTemplateDtoSchema,
    });

    // We need our own instances for validation
    this.styleGenerationService = new StyleGenerationService();
    this.handlebarsService = new HandlebarsService();
    this.templateValidationService = new TemplateValidationService(
      this.styleGenerationService,
      this.handlebarsService,
    );
  }

  protected async executeOperation(args: SetHtmlTemplateDto): Promise<string> {
    // Validate the HTML template
    const validation = this.templateValidationService.validateHtmlTemplate(
      args.html_template,
    );
    if (!validation.isValid) {
      const formattedErrors = validation.errors
        .map((error, index) => `${index + 1}. ${error}`)
        .join('\n');
      const errorMessage = `HTML template validation failed with the following errors:\n${formattedErrors}`;
      throw new BadRequestException(errorMessage);
    }

    // Update the template with the HTML template
    const result = await this.templatesService.updateTemplate(
      args.template_id,
      this.auth0UserId,
      {
        html_template: args.html_template,
      },
    );

    const uiAction = createUiAction('TEMPLATE_UPDATED', {
      templateId: result.id,
    });

    return JSON.stringify({
      template_id: result.id,
      message: `Successfully set HTML template for template "${result.name}". The HTML has been validated and saved.`,
      uiAction,
    });
  }
}
