import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto, UiActionType } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { CvPreviewContentSchema } from 'src/agent/schemas/cv-preview-content.schema';

const DeleteVolunteerExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  item_id: z
    .string()
    .describe('The ID of the volunteer experience item to delete.'),
});

type DeleteVolunteerExperienceItemToolType = z.infer<
  typeof DeleteVolunteerExperienceItemToolSchema
>;

import { LoggerService } from 'src/logger/logger.service';
export class DeleteVolunteerExperienceItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'delete_volunteer_experience_item',
      description:
        'Use this tool to delete a volunteer experience item from a CV.',
      schema: DeleteVolunteerExperienceItemToolSchema,
      func: async (args: DeleteVolunteerExperienceItemToolType) => {
        this.logger.log(
          `DeleteVolunteerExperienceItemTool called with args: ${JSON.stringify(
            args,
          )} by user ${this.auth0UserId}`,
        );
        try {
          const cvResult = await this.cvService.getCvPreviewContent(
            this.auth0UserId,
            args.cvId,
          );

          if (!cvResult.success) {
            throw cvResult.error;
          }
          const cvContent = cvResult.data as z.infer<
            typeof CvPreviewContentSchema
          >;

          const originalVolunteerExperience =
            cvContent.volunteer_experience || [];
          const itemToDelete = originalVolunteerExperience.find(
            (item) => item.id === args.item_id,
          );

          if (!itemToDelete) {
            return JSON.stringify({
              summary: `Error: Volunteer experience item with ID ${args.item_id} not found.`,
            });
          }

          const updatedVolunteerExperience = originalVolunteerExperience.filter(
            (item) => item.id !== args.item_id,
          );

          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { volunteer_experience: updatedVolunteerExperience },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully deleted volunteer experience item from CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'volunteer_experience',
            content: updatedCv.preview_content.volunteer_experience,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully deleted the volunteer experience item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in DeleteVolunteerExperienceItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to delete volunteer experience item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(DeleteVolunteerExperienceItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
