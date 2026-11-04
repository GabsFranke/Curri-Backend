import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { TemplatesService } from '../../../../cv/templates.service';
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
      description:
        'Use this tool to get a list of the CV templates available to the user: their own and the public ones. This should be your first step when a user wants to create a new CV, so you can present the options to them.',
      schema: z.object({
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. ' +
              'Include specific context to help users understand the action. ' +
              'Example: "Fetching available CV templates"',
          ),
      }),
      func: async () => {
        this.logger.log('ListAvailableCvTemplatesTool called');
        try {
          const templates = await this.templatesService.getAvailableTemplates(
            this.auth0UserId,
          );
          if (templates.length === 0) {
            return 'There are no CV templates available at the moment.';
          }
          const formattedTemplates = templates
            .map(
              (t, i) =>
                `${i + 1}. Name: ${t.name}\n   Description: ${t.description}\n   ID: ${t.id}`,
            )
            .join('\n\n');
          return `Here are the available CV templates:\n\n${formattedTemplates}`;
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
