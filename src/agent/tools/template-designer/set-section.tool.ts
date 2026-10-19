import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateSectionService } from '../../../cv/template-section.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { SetSectionDtoSchema, SetSectionDto } from './dto/set-section.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';
import { BadRequestException } from '@nestjs/common';

export class SetSectionTool extends BaseTemplateDesignerTool {
  private templateSectionService: TemplateSectionService;

  constructor(
    templatesService: TemplatesService,
    templateSectionService: TemplateSectionService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'set_section',
      description:
        'Use this tool to set the HTML content for a specific section of a template. The system will automatically apply fixes (add data-deletable-item to loop children, insert {{@index}} in array paths, wrap orphan expressions) before validation. Array sections (experience, education, projects, certifications, awards, publications, volunteer_experience, languages) should contain {{#each}} loops. Singleton sections (about_me, summary, skills) should contain direct content.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: SetSectionDtoSchema,
    });

    this.templateSectionService = templateSectionService;
  }

  protected async executeOperation(args: SetSectionDto): Promise<{
    template_id: string;
    section_name: string;
    message: string;
    applied_fixes: string[];
    warnings: string[];
    uiAction: import('../../dto/ui-action.dto').UiActionDto;
  }> {
    const { template_id, section_name, html } = args;

    try {
      // Set the section (this will auto-fix, validate, and store)
      const result = await this.templateSectionService.setSection(
        template_id,
        section_name,
        html,
        this.auth0UserId,
      );

      // Check if validation failed
      if (!result.success) {
        const formattedErrors = result.errors
          .map((error, index) => `${index + 1}. ${error}`)
          .join('\n');

        const appliedFixesMsg =
          result.appliedFixes.length > 0
            ? `\n\nAuto-fixes applied:\n${result.appliedFixes.map((fix, i) => `${i + 1}. ${fix}`).join('\n')}`
            : '';

        const errorMessage = `Section validation failed for "${section_name}".\n\nErrors:\n${formattedErrors}${appliedFixesMsg}\n\nFix these issues and try again.`;
        throw new BadRequestException(errorMessage);
      }

      // Get template name for response
      const template = await this.templatesService.getTemplateById(template_id);

      const uiAction = createUiAction('TEMPLATE_UPDATED', {
        templateId: template.id,
      });

      // Build response message
      let message = `Successfully set "${section_name}" section for template "${template.name}".`;

      if (result.appliedFixes.length > 0) {
        message += `\n\nAuto-fixes applied:\n${result.appliedFixes.map((fix, i) => `${i + 1}. ${fix}`).join('\n')}`;
      }

      if (result.warnings.length > 0) {
        message += `\n\nWarnings:\n${result.warnings.map((warn, i) => `${i + 1}. ${warn}`).join('\n')}`;
      }

      return {
        template_id: template.id,
        section_name,
        message,
        applied_fixes: result.appliedFixes,
        warnings: result.warnings,
        uiAction,
      };
    } catch (error) {
      // Handle BadRequestException with structured error data
      if (error instanceof BadRequestException) {
        const response = error.getResponse();

        // Check if response contains structured validation errors
        if (
          typeof response === 'object' &&
          response !== null &&
          'errors' in response
        ) {
          const errorData = response as {
            message: string;
            errors: string[];
            appliedFixes: string[];
            warnings?: string[];
          };

          const formattedErrors = errorData.errors
            .map((err, index) => `${index + 1}. ${err}`)
            .join('\n');

          const appliedFixesMsg =
            errorData.appliedFixes.length > 0
              ? `\n\nAuto-fixes applied:\n${errorData.appliedFixes.map((fix, i) => `${i + 1}. ${fix}`).join('\n')}`
              : '';

          const warningsMsg =
            errorData.warnings && errorData.warnings.length > 0
              ? `\n\nWarnings:\n${errorData.warnings.map((warn, i) => `${i + 1}. ${warn}`).join('\n')}`
              : '';

          const detailedError = `Section validation failed for "${section_name}".\n\nErrors:\n${formattedErrors}${appliedFixesMsg}${warningsMsg}\n\nFix these issues and try again.`;

          throw new BadRequestException(detailedError);
        }
      }

      // Re-throw other errors
      throw error;
    }
  }
}
