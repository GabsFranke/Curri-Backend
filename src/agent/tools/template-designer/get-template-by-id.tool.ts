import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  GetTemplateByIdDtoSchema,
  GetTemplateByIdDto,
} from './dto/get-template-by-id.dto';

import { ForbiddenException } from '@nestjs/common';

export class GetTemplateByIdTool extends BaseTemplateDesignerTool {
  constructor(
    templatesService: TemplatesService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'get_template_by_id',
      description:
        'Use this tool to retrieve a specific template by its ID. The template must be public or owned by you.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: GetTemplateByIdDtoSchema,
    });
  }

  protected async executeOperation(args: GetTemplateByIdDto): Promise<{
    template: unknown;
    message: string;
  }> {
    const { template_id } = args;

    const template = await this.templatesService.getTemplateById(template_id);

    if (!template.is_public && template.auth0_user_id !== this.auth0UserId) {
      throw new ForbiddenException('Template not found or access denied.');
    }

    return {
      template,
      message: `Successfully retrieved template "${template.name}".`,
    };
  }
}
