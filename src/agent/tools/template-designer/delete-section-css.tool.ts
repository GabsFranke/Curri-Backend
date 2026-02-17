import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateCssService } from '../../../cv/template-css.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  DeleteSectionCssDtoSchema,
  DeleteSectionCssDto,
} from './dto/delete-section-css.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';

export class DeleteSectionCssTool extends BaseTemplateDesignerTool {
  private templateCssService: TemplateCssService;

  constructor(
    templatesService: TemplatesService,
    templateCssService: TemplateCssService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'delete_section_css',
      description:
        'Use this tool to delete the CSS for a specific section. This removes the section from the section_css JSON. Global CSS and other sections are not affected.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: DeleteSectionCssDtoSchema,
    });

    this.templateCssService = templateCssService;
  }

  protected async executeOperation(args: DeleteSectionCssDto): Promise<{
    template_id: string;
    section_name: string;
    message: string;
    uiAction: import('../../dto/ui-action.dto').UiActionDto;
  }> {
    const { template_id, section_name } = args;

    // Delete the section CSS
    await this.templateCssService.deleteSectionCss(
      template_id,
      section_name,
      this.auth0UserId,
    );

    // Get template name for response
    const template = await this.templatesService.getTemplateById(template_id);

    const uiAction = createUiAction('TEMPLATE_UPDATED', {
      templateId: template.id,
    });

    return {
      template_id: template.id,
      section_name,
      message: `Successfully deleted CSS for section "${section_name}" in template "${template.name}". Section CSS has been removed.`,
      uiAction,
    };
  }
}
