import { z } from 'zod';
import {
  AGENT_TEMPLATE_GROUP_IDS,
  AGENT_TEMPLATE_LIST_LIMIT,
  TemplatesService,
  templateListNote,
} from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';

export class ListAvailableTemplatesTool extends BaseTemplateDesignerTool {
  constructor(templatesService: TemplatesService, auth0UserId: string) {
    super(templatesService, auth0UserId, {
      name: 'list_available_templates',
      description: `Use this tool to list the available templates: your own first, then the public ones, ${AGENT_TEMPLATE_LIST_LIMIT} at most. When more match, the answer says how many and you narrow with group (yours lists your own templates, the others the public ones) or search (words from a name, description or style).\n\nProvide a user_facing_msg parameter to display a clear message to the user.`,
      schema: z.object({
        group: z
          .enum(AGENT_TEMPLATE_GROUP_IDS)
          .optional()
          .describe('Only the templates of this group'),
        search: z
          .string()
          .optional()
          .describe(
            'Only templates with this text in their name, description or style',
          ),
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. ' +
              'Include specific context to help users understand the action. ' +
              'Example: "Browsing available CV templates"',
          ),
      }),
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    templates: Array<{
      id: string;
      name: string;
      description: string | null;
      is_public: boolean;
      is_owner: boolean;
    }>;
    message: string;
  }> {
    const { templates, total } =
      await this.templatesService.listTemplatesForAgent(this.auth0UserId, {
        group: typeof args.group === 'string' ? args.group : undefined,
        search: typeof args.search === 'string' ? args.search : undefined,
      });
    const note = templateListNote(templates.length, total);

    return {
      templates,
      message: `Found ${total} available templates, listing ${templates.length}.${note ? ` ${note}` : ''}`,
    };
  }
}
