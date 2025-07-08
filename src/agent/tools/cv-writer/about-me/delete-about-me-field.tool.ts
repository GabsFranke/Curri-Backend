import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { Logger } from '@nestjs/common';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/common/dto/ui-action.dto';

const OptionalAboutMeFieldEnum = z.enum([
  'address',
  'linkedin_url',
  'github_url',
  'portfolio_url',
  'website_url',
  'target_job_title',
]);

const DeleteAboutMeFieldToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  field_name: OptionalAboutMeFieldEnum.describe(
    'The name of the optional personal details field to delete.',
  ),
});

type DeleteAboutMeFieldToolType = z.infer<typeof DeleteAboutMeFieldToolSchema>;

export class DeleteAboutMeFieldTool extends DynamicStructuredTool {
  private readonly logger = new Logger(DeleteAboutMeFieldTool.name);

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'delete_about_me_field',
      description:
        'Use this tool to delete an optional field from the personal details section of a CV.',
      schema: DeleteAboutMeFieldToolSchema,
      func: async (args: DeleteAboutMeFieldToolType) => {
        this.logger.log(
          `DeleteAboutMeFieldTool called with args: ${JSON.stringify(
            args,
          )} by user ${this.auth0UserId}`,
        );
        try {
          const updates = {
            personal_details: { [args.field_name]: undefined },
          };
          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            updates,
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully deleted field ${args.field_name} from personal details for CV with ID: ${updatedCv.id}`,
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
            summary: `Successfully deleted the ${args.field_name} field from the personal details section.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in DeleteAboutMeFieldTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to delete personal details field. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
  }
}
