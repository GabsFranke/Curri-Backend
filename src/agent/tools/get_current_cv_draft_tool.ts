import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../cv/cv.service'; // Adjust path as needed
import { Logger } from '@nestjs/common';
import { getErrorMessage } from '../../common/utils/error.utils';
import { CvPreviewContentSchema } from '../schemas/cv-preview-content.schema'; // For default empty structure

// The actual CvPreviewContentSchema from '../schemas/cv-preview-content.schema'
// is used by the agent service for validation, so this placeholder is not needed here.

export class GetCurrentCvDraftTool extends DynamicStructuredTool {
  private readonly logger = new Logger(GetCurrentCvDraftTool.name);

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_current_cv_draft',
      description:
        'Fetches the current draft of the CV being worked on, identified by a `cvId`. The draft is returned as a complete JSON object adhering to the `cvPreviewContent` schema. Use this tool when you need to access the existing content of a CV before making refinements or if the user asks about the current state of their CV. You MUST provide the `cvId` of the CV to fetch.',
      schema: z.object({
        cvId: z
          .string()
          .describe('The unique identifier (UUID) of the CV draft to fetch.'),
      }),
      func: async ({ cvId }: { cvId: string }) => {
        try {
          const result = await this.cvService.getCvPreviewContent(
            this.auth0UserId,
            cvId,
          );

          if (!result.success) {
            // If the error is NotFoundException, it's a valid case where the CV might be new
            // or content doesn't exist yet. Return a default empty structure.
            if (result.error.name === 'NotFoundException') {
              this.logger.warn(
                `CV content not found for cvId ${cvId} in GetCurrentCvDraftTool (user: ${this.auth0UserId}). Returning default empty structure. Error: ${result.error.message}`,
              );
              // Return a default empty structure based on CvPreviewContentSchema
              const defaultEmptyCv = CvPreviewContentSchema.parse({});
              return JSON.stringify(defaultEmptyCv);
            }
            // For other errors, log and return an error message
            const serviceErrorMessage = getErrorMessage(
              result.error,
              `Service error while getting CV draft for cvId ${cvId}, user ${this.auth0UserId}`,
            );
            this.logger.error(serviceErrorMessage, result.error.stack);
            return `Error: Could not retrieve CV draft. Details: ${getErrorMessage(result.error)}`;
          }

          const cvPreviewContent = result.data;
          // The service now returns a default empty object if content is null/undefined,
          // so this explicit check might be redundant if the service guarantees a non-null/undefined object.
          // However, keeping it for safety or if the service behavior changes.
          if (cvPreviewContent === null || cvPreviewContent === undefined) {
            this.logger.warn(
              `CV content was null/undefined for cvId ${cvId} (user: ${this.auth0UserId}) even after successful service call. Returning default empty structure.`,
            );
            const defaultEmptyCv = CvPreviewContentSchema.parse({});
            return JSON.stringify(defaultEmptyCv);
          }
          return JSON.stringify(cvPreviewContent);
        } catch (error) {
          const contextMessage = `Error in GetCurrentCvDraftTool for cvId ${cvId}, user ${this.auth0UserId}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Could not retrieve CV draft. Details: ${getErrorMessage(error)}`;
        }
      },
    });
  }
}
