import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateLayoutService } from '../../../cv/template-layout.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { SetLayoutDtoSchema, SetLayoutDto } from './dto/set-layout.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';

export class SetLayoutTool extends BaseTemplateDesignerTool {
  private templateLayoutService: TemplateLayoutService;

  constructor(
    templatesService: TemplatesService,
    templateLayoutService: TemplateLayoutService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'set_layout',
      description:
        'Use this tool to set the layout HTML for a template. The layout must contain all 11 required section placeholders using the pattern {{#> section "name"}}{{/section}}. Required sections: about_me, summary, experience, education, projects, skills, certifications, awards, publications, volunteer_experience, languages. The layout defines the structural container (e.g., two-column grid, header/sidebar/main) without section content.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: SetLayoutDtoSchema,
    });

    this.templateLayoutService = templateLayoutService;
  }

  protected async executeOperation(args: SetLayoutDto): Promise<{
    template_id: string;
    message: string;
    uiAction: import('../../dto/ui-action.dto').UiActionDto;
  }> {
    const { template_id, html } = args;

    // Set the layout (this will validate and store)
    // Note: setLayout throws BadRequestException if validation fails
    await this.templateLayoutService.setLayout(
      template_id,
      html,
      this.auth0UserId,
    );

    // Get template name for response
    const template = await this.templatesService.getTemplateById(template_id);

    const uiAction = createUiAction('TEMPLATE_UPDATED', {
      templateId: template.id,
    });

    return {
      template_id: template.id,
      message: `Successfully set layout for template "${template.name}". The layout has been validated and saved.`,
      uiAction,
    };
  }
}
