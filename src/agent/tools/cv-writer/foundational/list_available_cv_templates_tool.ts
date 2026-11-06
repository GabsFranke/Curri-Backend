import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import {
  AGENT_TEMPLATE_GROUP_IDS,
  AGENT_TEMPLATE_LIST_LIMIT,
  TemplatesService,
  templateListNote,
} from '../../../../cv/templates.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { LoggerService } from 'src/logger/logger.service';

export class ListAvailableCvTemplatesTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private templatesService: TemplatesService,
    private auth0UserId: string,
  ) {
    super({
      name: 'list_available_cv_templates',
      description: `Use this tool to get a list of the CV templates available to the user: their own first, then the public ones, ${AGENT_TEMPLATE_LIST_LIMIT} at most. When more match, the answer says how many and you narrow with group (yours lists the user's own templates, the others the public ones) or search (words from a name, description or style). This should be your first step when a user wants to create a new CV, so you can present the options to them.`,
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
              'Example: "Fetching available CV templates"',
          ),
      }),
      func: async ({ group, search }: { group?: string; search?: string }) => {
        this.logger.log('ListAvailableCvTemplatesTool called');
        try {
          const { templates, total } =
            await this.templatesService.listTemplatesForAgent(
              this.auth0UserId,
              { group, search },
            );
          if (templates.length === 0) {
            return group || search
              ? 'No CV templates match. Try another group or a different search.'
              : 'There are no CV templates available at the moment.';
          }
          const formattedTemplates = templates
            .map(
              (t, i) =>
                `${i + 1}. Name: ${t.name}\n   Description: ${t.description ?? 'none'}\n   ID: ${t.id}`,
            )
            .join('\n\n');
          const note = templateListNote(templates.length, total);
          return `Here are the available CV templates (${templates.length} of ${total}):\n\n${formattedTemplates}${note ? `\n\n${note}` : ''}`;
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            'Error in ListAvailableCvTemplatesTool',
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to retrieve CV templates. Details: ${getErrorMessage(error)}`;
        }
      },
    });
    this.logger.setContext(ListAvailableCvTemplatesTool.name);
  }
}
