import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { StyleGenerationService } from '../../../cv/style-generation.service';
import {
  SetStyleVariablesDtoSchema,
  SetStyleVariablesDtoInput,
  StyleVariables,
} from './dto/set-style-variables.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';

export class SetStyleVariablesTool extends BaseTemplateDesignerTool {
  private styleGenerationService: StyleGenerationService;

  constructor(templatesService: TemplatesService, auth0UserId: string) {
    super(templatesService, auth0UserId, {
      name: 'set_style_variables',
      description:
        "Use this tool to define the template's theme by providing a style variables object. Returns the generated CSS variable names for use in the CSS.\n\nProvide a user_facing_msg parameter to display a clear message to the user.",
      schema: SetStyleVariablesDtoSchema,
    });

    // We need our own instance of StyleGenerationService for validation
    this.styleGenerationService = new StyleGenerationService();
  }

  /**
   * Convert array format from Gemini-compatible schema back to record format
   * Also converts numeric strings to numbers when appropriate
   */
  private convertArrayToRecord(
    entries: Array<{
      key: string;
      value: string;
    }>,
  ): Record<string, string | number> {
    const result: Record<string, string | number> = {};

    for (const entry of entries) {
      // Try to convert to number if it looks like a number
      const numValue = Number(entry.value);
      if (!isNaN(numValue) && entry.value.trim() !== '') {
        result[entry.key] = numValue;
      } else {
        result[entry.key] = entry.value;
      }
    }

    return result;
  }

  protected async executeOperation(
    args: SetStyleVariablesDtoInput,
  ): Promise<string> {
    // Convert array format to record format for internal use
    const styleVariables: StyleVariables = {
      typography: this.convertArrayToRecord(args.style_variables.typography),
      colors: this.convertArrayToRecord(args.style_variables.colors),
      layout: this.convertArrayToRecord(args.style_variables.layout),
    };

    try {
      // Check if template exists first
      this.logger.debug('Checking template existence...');
      const template = await this.templatesService.getTemplateById(
        args.template_id,
      );
      this.logger.debug(
        `Template found: ${template.name}, Owner: ${template.auth0_user_id}`,
      );

      // Verify ownership
      if (template.auth0_user_id !== this.auth0UserId) {
        throw new Error(
          `Template ownership mismatch. Expected: ${this.auth0UserId}, Actual: ${template.auth0_user_id}`,
        );
      }

      // Update the template with the style variables
      this.logger.debug('Updating template with style variables...');
      const result = await this.templatesService.updateTemplate(
        args.template_id,
        this.auth0UserId,
        {
          style_variables: styleVariables,
        },
      );
      this.logger.debug(`Template update successful: ${result.id}`);
      // Generate the CSS variable names for the agent to use
      const flattenedVariables =
        this.styleGenerationService['flattenStyleVariables'](styleVariables);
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
    } catch (error) {
      // Re-throw with more context
      if (error instanceof Error) {
        throw new Error(`set_style_variables failed: ${error.message}`);
      }
      throw new Error('set_style_variables failed: An unknown error occurred');
    }
  }
}
