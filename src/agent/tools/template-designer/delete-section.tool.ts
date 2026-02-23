import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateSectionService } from '../../../cv/template-section.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  DeleteSectionDtoSchema,
  DeleteSectionDto,
} from './dto/delete-section.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';

export class DeleteSectionTool extends BaseTemplateDesignerTool {
  private templateSectionService: TemplateSectionService;

  constructor(
    templatesService: TemplatesService,
    templateSectionService: TemplateSectionService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'delete_section',
      description:
        'Use this tool to delete (clear) the content of a specific section in a template. This removes the section HTML while preserving the layout and other sections.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: DeleteSectionDtoSchema,
    });

    this.templateSectionService = templateSectionService;
  }

  protected async executeOperation(args: DeleteSectionDto): Promise<{
    template_id: string;
    section_name: string;
    message: string;
    uiAction: import('../../dto/ui-action.dto').UiActionDto;
  }> {
    const { template_id, section_name } = args;

    // Delete the section
    await this.templateSectionService.deleteSection(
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
      message: `Successfully deleted "${section_name}" section from template "${template.name}". The section content has been cleared.`,
      uiAction,
    };
  }
}
