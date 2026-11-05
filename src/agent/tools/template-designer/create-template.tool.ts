import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  CreateTemplateDtoSchema,
  CreateTemplateDto,
} from './dto/create-template.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';

export class CreateTemplateTool extends BaseTemplateDesignerTool {
  private readonly REQUIRED_SECTIONS = [
    'about_me',
    'summary',
    'experience',
    'education',
    'projects',
    'skills',
    'certifications',
    'awards',
    'publications',
    'volunteer_experience',
    'languages',
  ];

  constructor(
    templatesService: TemplatesService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'create_template',
      description:
        "Use this tool to create a new template. Every call creates one, with a name that is unique for this user, and returns its template ID for the other tools and for the /templates/<id>/ files. Pass template_id only to rename one of the user's own templates: that changes its name and description and nothing else.\n\nProvide a user_facing_msg parameter to display a clear message to the user.",
      schema: CreateTemplateDtoSchema,
      // A template in the chat's context is not the one to rename or overwrite
      fromContext: false,
    });
  }

  /**
   * Generates a default layout HTML with all required section placeholders
   */
  private generateDefaultLayout(): string {
    // cv-container: the editor puts the page margins and page breaks on it
    let layout = '<div class="cv-container">\n';
    for (const section of this.REQUIRED_SECTIONS) {
      layout += `  {{#> section "${section}"}}{{/section}}\n`;
    }
    layout += '</div>';
    return layout;
  }

  protected async executeOperation(args: CreateTemplateDto): Promise<{
    template_id: string;
    message: string;
    uiAction: import('../../dto/ui-action.dto').UiActionDto;
    shared_artifacts: Record<string, unknown>;
  }> {
    const existingTemplateId = args.template_id;

    let styleIds: string[] = [];
    if (args.style_names && args.style_names.length > 0) {
      const styles = await this.templatesService.getStylesByNames(
        args.style_names,
      );
      styleIds = styles.map((style) => style.id);
      if (styleIds.length !== args.style_names.length) {
        const foundNames = styles.map((s) => s.name);
        const missingNames = args.style_names.filter(
          (n) => !foundNames.includes(n),
        );
        // Log a warning but proceed with the found styles
        this.logger.warn(
          `Some styles not found during template operation: ${missingNames.join(
            ', ',
          )}`,
        );
      }
    }

    let templateId: string;
    let message: string;
    let uiAction: import('../../dto/ui-action.dto').UiActionDto;

    if (existingTemplateId) {
      // Rename: only the name and description change, never the content
      this.logger.log(
        `Updating existing template metadata: ${existingTemplateId}`,
      );

      const result = await this.templatesService.updateTemplate(
        existingTemplateId,
        this.auth0UserId,
        {
          name: args.name,
          description: args.description,
        },
      );

      // Update styles if provided
      if (styleIds.length > 0) {
        await this.templatesService.setTemplateStyles(
          existingTemplateId,
          this.auth0UserId,
          args.style_names || [],
        );
      }

      templateId = existingTemplateId;
      message = `Successfully updated template "${result.name}" with ID: ${templateId}.`;
      uiAction = createUiAction('TEMPLATE_UPDATED', {
        templateId: result.id,
      });
    } else {
      // Create mode: create new template
      this.logger.log('Creating new template');

      // Create a minimal template with the new structure initialized
      // The agent will fill in the actual values with subsequent tool calls
      const result = await this.templatesService.createTemplate(
        this.auth0UserId,
        {
          name: args.name,
          description: args.description,
          style_variables: {
            typography: {},
            colors: {},
            layout: {},
          },
          // Initialize layout with all 11 section placeholders
          layout_html: this.generateDefaultLayout(),
          // Initialize sections as empty object
          sections: {},
          // Initialize global CSS as empty string
          global_css: '',
          // Initialize section CSS as empty object
          section_css: {},
          styleIds: styleIds,
        },
      );

      templateId = result.id;
      message = `Successfully created template "${result.name}" with ID: ${templateId}. Use this ID with other tools to set the template content.`;
      uiAction = createUiAction('TEMPLATE_CREATED', {
        template: result,
      });
    }

    this.logger.log(`Template operation completed with ID: ${templateId}`);

    return {
      template_id: templateId,
      message,
      uiAction,
      shared_artifacts: {
        templateId,
      },
    };
  }
}
