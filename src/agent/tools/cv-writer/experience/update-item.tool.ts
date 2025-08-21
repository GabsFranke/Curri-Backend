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
import { LoggerService } from 'src/logger/logger.service';

const UpdateExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  experience_item: ExperienceItemSchema.describe(
    'The updated experience item. The `id` field is required.',
  ),
});

type UpdateExperienceItemToolType = z.infer<
  typeof UpdateExperienceItemToolSchema
>;

export class UpdateExperienceItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_experience_item',
      description: 'Use this tool to update an experience item in a CV.',
      schema: UpdateExperienceItemToolSchema,
      func: async (args: UpdateExperienceItemToolType) => {
        this.logger.log(
          `UpdateExperienceItemTool called with args: ${JSON.stringify(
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

          const updatedExperience = (cvContent.experience || []).map((item) =>
            item.id === args.experience_item.id ? args.experience_item : item,
          );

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
            `Successfully updated experience item in CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'experience',
            content: updatedCv.preview_content.experience,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully updated the experience item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in UpdateExperienceItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update experience item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(UpdateExperienceItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
