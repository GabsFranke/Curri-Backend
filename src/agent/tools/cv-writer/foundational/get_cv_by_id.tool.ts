import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { LoggerService } from 'src/logger/logger.service';

export class GetCvByIdTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_cv_by_id',
      description:
        'Fetches the full details of a specific CV using its ID. Use this tool when you know the ID of the CV you need to inspect or modify.',
      schema: z.object({
        cv_id: z.string().describe('The UUID of the CV to fetch.'),
      }),
      func: async ({ cv_id }: { cv_id: string }) => {
        try {
          const result = await this.cvService.getCvWithTemplate(
            this.auth0UserId,
            cv_id,
          );

          if (!result.success) {
            const serviceErrorMessage = getErrorMessage(
              result.error,
              `Service error while fetching CV ${cv_id} for user ${this.auth0UserId}`,
            );
            this.logger.error(serviceErrorMessage, result.error.stack);
            return `Error: Could not retrieve the CV with ID ${cv_id}. Details: ${getErrorMessage(result.error)}`;
          }

          const cv = result.data;
          if (!cv) {
            return `Error: No CV found with ID ${cv_id}.`;
          }
          return JSON.stringify(cv);
        } catch (error) {
          const contextMessage = `Error in GetCvByIdTool for user ${this.auth0UserId} and CV ${cv_id}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Could not retrieve the CV with ID ${cv_id}. Details: ${getErrorMessage(error)}`;
        }
      },
    });
    this.logger.setContext(GetCvByIdTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
