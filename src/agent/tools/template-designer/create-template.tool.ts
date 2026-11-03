import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  CreateTemplateDtoSchema,
  CreateTemplateDto,
} from './dto/create-template.dto';
import { createUiAction } from '../../../agent/dto/ui-action.factory';
import { AgentState } from '../../types/agent-state';
import {
  getResourceArtifact,
  isValidResourceId,
} from '../shared/artifact-management.util';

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
        'Use this tool to create a new template record or update an existing one if a templateId is already in context. Returns the template ID for use with other tools.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: CreateTemplateDtoSchema,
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

  protected async executeOperation(
    args: CreateTemplateDto,
    state?: AgentState,
  ): Promise<{
    template_id: string;
    message: string;
    uiAction: import('../../dto/ui-action.dto').UiActionDto;
    shared_artifacts: Record<string, unknown>;
  }> {
    // Check for existing templateId using artifact precedence
    let existingTemplateId = state
      ? getResourceArtifact(state, 'templateId', this.logger)
      : undefined;

    // Validate templateId if present
    if (existingTemplateId && !isValidResourceId(existingTemplateId)) {
      this.logger.warn(
        `Invalid templateId format in artifacts: ${String(existingTemplateId)}, will create new template`,
      );
      existingTemplateId = undefined;
    }

    // Verify resource exists if templateId is present
    if (existingTemplateId) {
      try {
        await this.templatesService.getTemplateById(existingTemplateId);
        this.logger.debug(
          `Found existing template: ${existingTemplateId}, will update it`,
        );
      } catch {
        this.logger.warn(
          `Template ${existingTemplateId} not found, creating new template instead`,
        );
        existingTemplateId = undefined;
      }
    }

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
      // Update mode: update existing template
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
          is_public: false,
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
