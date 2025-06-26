import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../cv/cv.service';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
} from '../schemas/cv-preview-content.schema';
import { Logger } from '@nestjs/common';
import { getErrorMessage } from '../../common/utils/error.utils';

export class UpdateCvDraftTool extends DynamicStructuredTool {
  private readonly logger = new Logger(UpdateCvDraftTool.name);

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_cv_draft',
      description:
        'Updates an existing CV draft with the provided partial content. You MUST provide the `cvId` of the CV to update and a `updates` object containing only the fields to be changed.',
      schema: z.object({
        cvId: z
          .string()
          .describe('The unique identifier (UUID) of the CV draft to update.'),
        updates: CvPreviewContentSchema.partial().describe(
          'A JSON object containing only the fields of the CV to update.',
        ),
      }),
      func: async ({
        cvId,
        updates,
      }: {
        cvId: string;
        updates: Partial<CvPreviewContentType>;
      }) => {
        try {
          const result = await this.cvService.updateCvDraft(
            this.auth0UserId,
            cvId,
            updates,
          );

          if (!result.success) {
            const serviceErrorMessage = getErrorMessage(
              result.error,
              `Service error while updating CV draft for cvId ${cvId}, user ${this.auth0UserId}`,
            );
            this.logger.error(serviceErrorMessage, result.error.stack);
            return `Error: Failed to update CV draft. Details: ${getErrorMessage(
              result.error,
            )}`;
          }

          return JSON.stringify(result.data);
        } catch (error) {
          const contextMessage = `Error in UpdateCvDraftTool for cvId ${cvId}, user ${this.auth0UserId}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update CV draft. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
  }
}
