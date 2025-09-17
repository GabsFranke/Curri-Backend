import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { StyleGenerationService } from '../../../cv/style-generation.service';
import {
  SetStyleVariablesDtoSchema,
  SetStyleVariablesDto,
} from './dto/set-style-variables.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';

export class SetStyleVariablesTool extends BaseTemplateDesignerTool {
  private styleGenerationService: StyleGenerationService;

  constructor(templatesService: TemplatesService, auth0UserId: string) {
    super(templatesService, auth0UserId, {
      name: 'set_style_variables',
      description:
        "Use this tool to define the template's theme by providing a style variables object. Returns the generated CSS variable names for use in the CSS.",
      schema: SetStyleVariablesDtoSchema,
    });

    // We need our own instance of StyleGenerationService for validation
    this.styleGenerationService = new StyleGenerationService();
  }

  protected async executeOperation(
    args: SetStyleVariablesDto,
  ): Promise<string> {
    // The validation is now handled by the Zod schema, so we can remove the explicit check.

    // Update the template with the style variables
    const result = await this.templatesService.updateTemplate(
      args.template_id,
      this.auth0UserId,
      {
        style_variables: args.style_variables,
      },
    );

    // Generate the CSS variable names for the agent to use
    const flattenedVariables = this.styleGenerationService[
      'flattenStyleVariables'
    ](args.style_variables);
    const cssVariableNames = Object.keys(flattenedVariables).map(
      (key) => `--${key}`,
    );

    const uiAction = createUiAction('TEMPLATE_UPDATED', {
      templateId: result.id,
    });

    return JSON.stringify({
      template_id: result.id,
      css_variable_names: cssVariableNames,
      message: `Successfully set style variables for template "${result.name}". You can now use these CSS variables in your CSS: ${cssVariableNames.join(', ')}`,
      uiAction,
    });
  }
}
