import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  VolunteerExperienceItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';

const UpdateVolunteerExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  volunteer_experience_item: VolunteerExperienceItemSchema.describe(
    'The updated volunteer experience item. The `id` field is required.',
  ),
});

type UpdateVolunteerExperienceItemToolType = z.infer<
  typeof UpdateVolunteerExperienceItemToolSchema
>;

import { LoggerService } from 'src/logger/logger.service';
export class UpdateVolunteerExperienceItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_volunteer_experience_item',
      description:
        'Use this tool to update a volunteer experience item in a CV.',
      schema: UpdateVolunteerExperienceItemToolSchema,
      func: async (args: UpdateVolunteerExperienceItemToolType) => {
        this.logger.log(
          `UpdateVolunteerExperienceItemTool called with args: ${JSON.stringify(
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

          const updatedVolunteerExperience = (
            cvContent.volunteer_experience || []
          ).map((item) =>
            item.id === args.volunteer_experience_item.id
              ? args.volunteer_experience_item
              : item,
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
            `Successfully updated volunteer experience item in CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'volunteer_experience',
            content: updatedCv.preview_content.volunteer_experience,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully updated the volunteer experience item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in UpdateVolunteerExperienceItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update volunteer experience item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(UpdateVolunteerExperienceItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
