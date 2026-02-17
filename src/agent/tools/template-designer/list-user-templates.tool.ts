import { z } from 'zod';
import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';

export class ListUserTemplatesTool extends BaseTemplateDesignerTool {
  constructor(
    templatesService: TemplatesService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'list_user_templates',
      description:
        'Use this tool to list all of your own templates.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: z.object({
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. ' +
              'Include specific context to help users understand the action. ' +
              'Example: "Retrieving your custom templates"',
          ),
      }),
    });
  }

  protected async executeOperation(): Promise<{
    templates: Array<{ id: string; name: string; description: string | null }>;
    message: string;
  }> {
    const templates = await this.templatesService.getTemplatesForUser(
      this.auth0UserId,
      1,
      100, // Assuming a max of 100 templates for now
      false, // Only fetch user templates (not public ones)
      undefined,
    );

    const templateList = templates.data.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
    }));

    return {
      templates: templateList,
      message: `Found ${templateList.length} user templates.`,
    };
  }
}
