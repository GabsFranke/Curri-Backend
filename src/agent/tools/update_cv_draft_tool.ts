import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../cv/cv.service'; // Adjust path as needed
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
        'Updates and saves the current CV draft with the provided content. You MUST provide the `cvId` of the CV to update and the complete `cvContent` as a valid JSON object adhering to the `cvPreviewContent` schema. Use this tool only when you have generated a complete and valid JSON for the entire CV and are ready to persist the changes. Ensure the `cvContent` you provide is the full, updated CV, not just a partial section.',
      schema: z.object({
        cvId: z
          .string()
          .describe('The unique identifier (UUID) of the CV draft to update.'),
        cvContent: CvPreviewContentSchema.describe(
          'A JSON object representing the complete CV content, adhering to the cvPreviewContent schema.',
        ),
      }),
      func: async ({
        cvId,
        cvContent,
      }: {
        cvId: string;
        cvContent: CvPreviewContentType;
      }) => {
        try {
          // The cvContent is already parsed by Zod into a JavaScript object
          // due to the schema definition in DynamicStructuredTool.
          const result = await this.cvService.updateCvPreviewContent(
            this.auth0UserId,
            cvId,
            cvContent, // This is already a JS object
          );

          if (!result.success) {
            const serviceErrorMessage = getErrorMessage(
              result.error,
              `Service error while updating CV draft for cvId ${cvId}, user ${this.auth0UserId}`,
            );
            this.logger.error(serviceErrorMessage, result.error.stack);
            return `Error: Failed to update CV draft. Details: ${getErrorMessage(result.error)}`;
          }

          return 'CV draft updated successfully.';
        } catch (error) {
          // This catch block handles errors from the Zod parsing (less likely for cvContent if schema is robust)
          // or other unexpected errors within the tool's func execution itself.
          const contextMessage = `Error in UpdateCvDraftTool for cvId ${cvId}, user ${this.auth0UserId}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update CV draft. Details: ${getErrorMessage(error)}`;
        }
      },
    });
  }
}
