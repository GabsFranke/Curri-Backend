import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { SubscriptionTier } from '@prisma/client';
import {
  CreateTemplateDtoSchema,
  CreateTemplateDto,
} from './dto/create-template.dto';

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
    // Create a minimal template with empty placeholders for the required fields
    // The agent will fill in the actual values with subsequent tool calls
    const result = await this.templatesService.createTemplate(
      this.auth0UserId,
      {
        name: args.name,
        description: args.description,
        required_tier: SubscriptionTier.FREE,
        is_public: false,
        style_variables: {
          typography: {},
          colors: {},
          layout: {},
        },
        base_css: '',
        html_template: '',
      },
    );

    return JSON.stringify({
      template_id: result.id,
      message: `Successfully created template "${result.name}" with ID: ${result.id}. Use this ID with other tools to set the template content.`,
    });
  }
}
