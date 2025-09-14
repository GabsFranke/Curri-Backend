import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { TemplateValidationService } from '../../../cv/template-validation.service';
import { StyleGenerationService } from '../../../cv/style-generation.service';
import { ValidateTemplateDtoSchema, ValidateTemplateDto } from './dto';

export class ValidateTemplateTool extends BaseTemplateDesignerTool {
  constructor(
    templatesService: TemplatesService,
    auth0UserId: string,
    private readonly templateValidationService: TemplateValidationService,
  ) {
    super(templatesService, auth0UserId, {
      name: 'validate_template',
      description:
        "Use this tool to validate a template's HTML structure and CSS. Returns validation results for both.",
      schema: ValidateTemplateDtoSchema,
    });
  }

  protected async executeOperation(args: ValidateTemplateDto): Promise<string> {
    // Get the template
    const template = await this.templatesService.getTemplateById(
      args.template_id,
    );

    // Validate the HTML template
    const htmlValidation = this.templateValidationService.validateHtmlTemplate(
      template.html_template,
    );

    // Validate the CSS
    const cssValidation = this.templateValidationService.validateBaseCss(
      template.base_css,
      template.style_variables,
    );

    return JSON.stringify({
      template_id: template.id,
      html_validation: {
        is_valid: htmlValidation.isValid,
        errors: htmlValidation.errors,
      },
      css_validation: {
        is_valid: cssValidation.isValid,
        errors: cssValidation.errors,
      },
      message: 'Template validation completed.',
    });
  }
}
