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
import { v4 as uuidv4 } from 'uuid';

const AddVolunteerExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  volunteer_experience_item: VolunteerExperienceItemSchema.omit({
    id: true,
  }).describe('The new volunteer experience item to add.'),
});

type AddVolunteerExperienceItemToolType = z.infer<
  typeof AddVolunteerExperienceItemToolSchema
>;

import { LoggerService } from 'src/logger/logger.service';
export class AddVolunteerExperienceItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'add_volunteer_experience_item',
      description: 'Use this tool to add a volunteer experience item to a CV.',
      schema: AddVolunteerExperienceItemToolSchema,
      func: async (args: AddVolunteerExperienceItemToolType) => {
        this.logger.log(
          `AddVolunteerExperienceItemTool called with args: ${JSON.stringify(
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
          const newVolunteerExperienceItem = {
            ...args.volunteer_experience_item,
            id: uuidv4(),
          };

          const updatedVolunteerExperience = [
            ...(cvContent.volunteer_experience || []),
            newVolunteerExperienceItem,
          ];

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
            `Successfully added volunteer experience item to CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'volunteer_experience',
            content: updatedCv.preview_content.volunteer_experience,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully added the new volunteer experience item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in AddVolunteerExperienceItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to add volunteer experience item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(AddVolunteerExperienceItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
