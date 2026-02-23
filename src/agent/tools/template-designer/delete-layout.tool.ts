import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateLayoutService } from '../../../cv/template-layout.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  DeleteLayoutDtoSchema,
  DeleteLayoutDto,
} from './dto/delete-layout.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';

export class DeleteLayoutTool extends BaseTemplateDesignerTool {
  private templateLayoutService: TemplateLayoutService;

  constructor(
    templatesService: TemplatesService,
    templateLayoutService: TemplateLayoutService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'delete_layout',
      description:
        'Use this tool to delete (reset) the layout for a template. This will reset the layout to a default empty structure containing all 10 required section placeholders.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: DeleteLayoutDtoSchema,
    });

    this.templateLayoutService = templateLayoutService;
  }

  protected async executeOperation(args: DeleteLayoutDto): Promise<{
    template_id: string;
    message: string;
    uiAction: import('../../dto/ui-action.dto').UiActionDto;
  }> {
    const { template_id } = args;

    // Delete the layout (reset to default)
    await this.templateLayoutService.deleteLayout(
      template_id,
      this.auth0UserId,
    );

    // Get template name for response
    const template = await this.templatesService.getTemplateById(template_id);

    const uiAction = createUiAction('TEMPLATE_UPDATED', {
      templateId: template.id,
    });

    return {
      template_id: template.id,
      message: `Successfully reset layout for template "${template.name}" to default structure with all section placeholders.`,
      uiAction,
    };
  }
}
