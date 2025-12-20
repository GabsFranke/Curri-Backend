import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateCssService } from '../../../cv/template-css.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { StyleGenerationService } from '../../../cv/style-generation.service';
import {
  SetStyleVariablesDtoSchema,
  SetStyleVariablesDtoInput,
  StyleVariables,
} from './dto/set-style-variables.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';
import { BadRequestException } from '@nestjs/common';

export class SetStyleVariablesTool extends BaseTemplateDesignerTool {
  private templateCssService: TemplateCssService;
  private styleGenerationService: StyleGenerationService;

  constructor(
    templatesService: TemplatesService,
    templateCssService: TemplateCssService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'set_style_variables',
      description:
        "Use this tool to define the template's theme by providing a style variables object. Returns the generated CSS variable names for use in the CSS.\n\nProvide a user_facing_msg parameter to display a clear message to the user.",
      schema: SetStyleVariablesDtoSchema,
    });

    this.templateCssService = templateCssService;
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

    // Set style variables using TemplateCssService (this will validate and store)
    const result = await this.templateCssService.setStyleVariables(
      args.template_id,
      styleVariables,
      this.auth0UserId,
    );

    // Check if validation failed
    if (!result.success) {
      const formattedErrors = (result.errors || [])
        .map((error, index) => `${index + 1}. ${error}`)
        .join('\n');
      const errorMessage = `Style variables validation failed.\n\nErrors:\n${formattedErrors}\n\nFix these issues and try again. Ensure all variable keys use consistent naming (hyphens, not underscores).`;
      throw new BadRequestException(errorMessage);
    }

    // Get template name for response
    const template = await this.templatesService.getTemplateById(
      args.template_id,
    );

    // Generate the CSS variable names for the agent to use
    const flattenedVariables =
      this.styleGenerationService['flattenStyleVariables'](styleVariables);
    const cssVariableNames = Object.keys(flattenedVariables).map(
      (key) => `--${key}`,
    );

    const uiAction = createUiAction('TEMPLATE_UPDATED', {
      templateId: template.id,
    });

    return JSON.stringify({
      template_id: template.id,
      css_variable_names: cssVariableNames,
      message: `Successfully set style variables for template "${template.name}". You can now use these CSS variables in your CSS: ${cssVariableNames.join(', ')}`,
      uiAction,
    });
  }
}
