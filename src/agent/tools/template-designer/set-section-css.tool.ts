import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateCssService } from '../../../cv/template-css.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  SetSectionCssDtoSchema,
  SetSectionCssDto,
} from './dto/set-section-css.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';
import { BadRequestException } from '@nestjs/common';

export class SetSectionCssTool extends BaseTemplateDesignerTool {
  private templateCssService: TemplateCssService;

  constructor(
    templatesService: TemplatesService,
    templateCssService: TemplateCssService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'set_section_css',
      description:
        'Use this tool to set the CSS for a specific section. Section CSS is scoped to that section and applies only to its content. All themeable values (colors, sizes) must use CSS variables. Hardcoded values will be rejected.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: SetSectionCssDtoSchema,
    });

    this.templateCssService = templateCssService;
  }

  protected async executeOperation(args: SetSectionCssDto): Promise<{
    template_id: string;
    section_name: string;
    message: string;
    uiAction: import('../../dto/ui-action.dto').UiActionDto;
  }> {
    const { template_id, section_name, css } = args;

    // Set the section CSS (this will validate and store)
    const result = await this.templateCssService.setSectionCss(
      template_id,
      section_name,
      css,
      this.auth0UserId,
    );

    // Check if validation failed
    if (!result.success) {
      const formattedErrors = (result.errors || [])
        .map((error, index) => `${index + 1}. ${error}`)
        .join('\n');
      const errorMessage = `Section CSS validation failed for "${section_name}".\n\nErrors:\n${formattedErrors}\n\nFix these issues and try again. Remember: all themeable values must use CSS variables from style_variables.`;
      throw new BadRequestException(errorMessage);
    }

    // Get template name for response
    const template = await this.templatesService.getTemplateById(template_id);

    const uiAction = createUiAction('TEMPLATE_UPDATED', {
      templateId: template.id,
    });

    // Include warnings if any
    const warningMessage = result.warnings?.length
      ? `\n\nWarnings:\n${result.warnings.map((w, i) => `${i + 1}. ${w}`).join('\n')}`
      : '';

    return {
      template_id: template.id,
      section_name,
      message: `Successfully set CSS for section "${section_name}" in template "${template.name}". The CSS has been validated and saved.${warningMessage}`,
      uiAction,
    };
  }
}
