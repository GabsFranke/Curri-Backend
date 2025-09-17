import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  CreateTemplateDtoSchema,
  CreateTemplateDto,
} from './dto/create-template.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';

export class CreateTemplateTool extends BaseTemplateDesignerTool {
  constructor(templatesService: TemplatesService, auth0UserId: string) {
    super(templatesService, auth0UserId, {
      name: 'create_template',
      description:
        'Use this tool to create a new template record. Returns the template ID for use with other tools.',
      schema: CreateTemplateDtoSchema,
    });
  }

  protected async executeOperation(args: CreateTemplateDto): Promise<string> {
    let styleIds: string[] = [];
    if (args.style_names && args.style_names.length > 0) {
      const styles = await this.templatesService.getStylesByNames(
        args.style_names,
      );
      styleIds = styles.map((style) => style.id);
      if (styleIds.length !== args.style_names.length) {
        const foundNames = styles.map((s) => s.name);
        const missingNames = args.style_names.filter(
          (n) => !foundNames.includes(n),
        );
        // Log a warning but proceed with the found styles
        console.warn(
          `Some styles not found during template creation: ${missingNames.join(
            ', ',
          )}`,
        );
      }
    }

    // Create a minimal template with empty placeholders for the required fields
    // The agent will fill in the actual values with subsequent tool calls
    const result = await this.templatesService.createTemplate(
      this.auth0UserId,
      {
        name: args.name,
        description: args.description,
        is_public: false,
        style_variables: {
          typography: {},
          colors: {},
          layout: {},
        },
        base_css: '',
        html_template: '',
        styleIds: styleIds,
      },
    );

    const uiAction = createUiAction('TEMPLATE_CREATED', {
      template: result,
    });

    return JSON.stringify({
      template_id: result.id,
      message: `Successfully created template "${result.name}" with ID: ${result.id}. Use this ID with other tools to set the template content.`,
      uiAction,
    });
  }
}
