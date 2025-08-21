import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  ExperienceItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { v4 as uuidv4 } from 'uuid';
import { LoggerService } from 'src/logger/logger.service';

const AddExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  experience_item: ExperienceItemSchema.omit({ id: true }).describe(
    'The new experience item to add.',
  ),
});

type AddExperienceItemToolType = z.infer<typeof AddExperienceItemToolSchema>;

export class AddExperienceItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'add_experience_item',
      description: 'Use this tool to add an experience item to a CV.',
      schema: AddExperienceItemToolSchema,
      func: async (args: AddExperienceItemToolType) => {
        this.logger.log(
          `AddExperienceItemTool called with args: ${JSON.stringify(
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
          const newExperienceItem = {
            ...args.experience_item,
            id: uuidv4(),
          };

          const updatedExperience = [
            ...(cvContent.experience || []),
            newExperienceItem,
          ];

          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { experience: updatedExperience },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully added experience item to CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'experience',
            content: updatedCv.preview_content.experience,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully added the new experience item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in AddExperienceItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to add experience item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(AddExperienceItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
