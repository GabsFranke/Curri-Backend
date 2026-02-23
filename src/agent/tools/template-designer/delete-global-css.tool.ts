import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateCssService } from '../../../cv/template-css.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  DeleteGlobalCssDtoSchema,
  DeleteGlobalCssDto,
} from './dto/delete-global-css.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';

export class DeleteGlobalCssTool extends BaseTemplateDesignerTool {
  private templateCssService: TemplateCssService;

  constructor(
    templatesService: TemplatesService,
    templateCssService: TemplateCssService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'delete_global_css',
      description:
        'Use this tool to delete the global CSS for a template. This resets the global CSS to an empty string. Section CSS and style variables are not affected.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: DeleteGlobalCssDtoSchema,
    });

    this.templateCssService = templateCssService;
  }

  protected async executeOperation(args: DeleteGlobalCssDto): Promise<{
    template_id: string;
    message: string;
    uiAction: import('../../dto/ui-action.dto').UiActionDto;
  }> {
    const { template_id } = args;

    // Delete the global CSS
    await this.templateCssService.deleteGlobalCss(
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
      message: `Successfully deleted global CSS for template "${template.name}". Global CSS has been reset to empty.`,
      uiAction,
    };
  }
}
