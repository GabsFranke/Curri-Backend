import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/common/dto/ui-action.dto';
import { CvPreviewContentSchema } from 'src/agent/schemas/cv-preview-content.schema';
import { LoggerService } from 'src/logger/logger.service';

const UpdateAboutMeToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  about_me: CvPreviewContentSchema.shape.personal_details.describe(
    'The new personal details object for the CV.',
  ),
});

type UpdateAboutMeToolType = z.infer<typeof UpdateAboutMeToolSchema>;

export class UpdateAboutMeTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_about_me',
      description:
        'Use this tool to update the personal details section of a CV.',
      schema: UpdateAboutMeToolSchema,
      func: async (args: UpdateAboutMeToolType) => {
        this.logger.log(
          `UpdateAboutMeTool called with args: ${JSON.stringify(
            args,
          )} by user ${this.auth0UserId}`,
        );
        try {
          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { personal_details: args.about_me },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully updated personal details for CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = {
            type: 'UPDATE_CV_SECTION',
            payload: {
              section: 'personal_details',
              content: updatedCv.preview_content.personal_details,
            },
          };

          return JSON.stringify({
            uiAction,
            summary: `Successfully updated the personal details section.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in UpdateAboutMeTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update personal details. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(UpdateAboutMeTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
