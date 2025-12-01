import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service'; // Adjust path as needed
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { LoggerService } from 'src/logger/logger.service';

export class ListUserCvsTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'list_user_cvs',
      description:
        "Lists key details of the user's existing CVs, such as their names or titles, and last updated dates. Use this tool ONLY when the user wants to edit or refine an existing CV, but it's unclear WHICH specific CV they are referring to, and a clear `cvId` was not provided in the initial context. After listing the CVs, you should ask the user to specify which one they want to work on. This tool takes no input parameters from you.",
      schema: z.object({
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. ' +
              'Include specific context to help users understand the action. ' +
              'Example: "Retrieving your CV list"',
          ),
      }),
      func: async ({ user_facing_msg }: { user_facing_msg?: string } = {}) => {
        try {
          const result = await this.cvService.listUserCvIdentifiers(
            this.auth0UserId,
          );

          if (!result.success) {
            const serviceErrorMessage = getErrorMessage(
              result.error,
              `Service error while listing CVs for user ${this.auth0UserId}`,
            );
            this.logger.error(
              serviceErrorMessage,
              result.error.stack, // result.error is an HttpException, so it should have a stack
            );
            return `Error: Could not retrieve the list of your CVs. Details: ${getErrorMessage(result.error)}`;
          }

          const cvIdentifiers = result.data;
          if (!cvIdentifiers || cvIdentifiers.length === 0) {
            return JSON.stringify([]); // Return empty array string if no CVs
          }
          return JSON.stringify(cvIdentifiers);
        } catch (error) {
          const contextMessage = `Error in ListUserCvsTool for user ${this.auth0UserId}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Could not retrieve the list of your CVs. Details: ${getErrorMessage(error)}`;
        }
      },
    });
    this.logger.setContext(ListUserCvsTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
