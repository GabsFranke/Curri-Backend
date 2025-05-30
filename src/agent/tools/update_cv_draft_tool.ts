import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../cv/cv.service'; // Adjust path as needed
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
} from '../schemas/cv-preview-content.schema';

export class UpdateCvDraftTool extends DynamicStructuredTool {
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
          .uuid()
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
          // The CvService.updateCvPreviewContent should expect an object.
          await this.cvService.updateCvPreviewContent(
            this.auth0UserId,
            cvId,
            cvContent,
          );
          return 'CV draft updated successfully.';
        } catch (error) {
          let errorMessage = 'Failed to update CV draft.';
          let errorStackForLogging: string | undefined = undefined;

          if (error instanceof Error) {
            errorStackForLogging = error.stack;
            if (error.message.toLowerCase().includes('not found')) {
              errorMessage =
                'Could not update CV draft. CV not found for the user.';
            } else {
              errorMessage = `Failed to update CV draft: ${error.message}`;
            }
          } else if (typeof error === 'string') {
            if (error.toLowerCase().includes('not found')) {
              errorMessage =
                'Could not update CV draft. CV not found for the user.';
            } else {
              errorMessage = `Failed to update CV draft: ${error}`;
            }
          } else if (
            error &&
            typeof (error as Record<string, unknown>).message === 'string'
          ) {
            const specificErrorMessage = (error as Record<string, unknown>)
              .message as string;
            errorStackForLogging = (error as Record<string, unknown>).stack as
              | string
              | undefined;
            if (specificErrorMessage.toLowerCase().includes('not found')) {
              errorMessage =
                'Could not update CV draft. CV not found for the user.';
            } else {
              errorMessage = `Failed to update CV draft: ${specificErrorMessage}`;
            }
          }

          console.error(
            `Error in update_cv_draft_tool for user ${this.auth0UserId}: ${errorMessage}`,
            errorStackForLogging || error, // Log original error if stack is not available
          );
          return `Error: ${errorMessage}`;
        }
      },
    });
  }
}
