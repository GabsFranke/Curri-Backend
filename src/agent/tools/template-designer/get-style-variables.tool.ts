import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  GetTemplateByIdDtoSchema,
  GetTemplateByIdDto,
} from './dto/get-template-by-id.dto';

import { ForbiddenException } from '@nestjs/common';

export class GetStyleVariablesTool extends BaseTemplateDesignerTool {
  constructor(templatesService: TemplatesService, auth0UserId: string) {
    super(templatesService, auth0UserId, {
      name: 'get_style_variables',
      description:
        'Use this tool to retrieve the style variables for a given template.',
      schema: GetTemplateByIdDtoSchema,
    });
  }

  protected async executeOperation(args: GetTemplateByIdDto): Promise<string> {
    const { template_id } = args;

    const template = await this.templatesService.getTemplateById(template_id);

    if (!template.is_public && template.auth0_user_id !== this.auth0UserId) {
      throw new ForbiddenException('Template not found or access denied.');
    }

    return JSON.stringify({
      template_id: template.id,
      style_variables: template.style_variables,
      message: `Successfully retrieved style variables for template "${template.name}".`,
    });
  }
}
