import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  EducationItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { LoggerService } from 'src/logger/logger.service';

const UpdateEducationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  education_item: EducationItemSchema.describe(
    'The updated education item. The `id` field is required.',
  ),
});

type UpdateEducationItemToolType = z.infer<
  typeof UpdateEducationItemToolSchema
>;

export class UpdateEducationItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_education_item',
      description: 'Use this tool to update an education item in a CV.',
      schema: UpdateEducationItemToolSchema,
      func: async (args: UpdateEducationItemToolType) => {
        this.logger.log(
          `UpdateEducationItemTool called with args: ${JSON.stringify(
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

          const updatedEducation = (cvContent.education || []).map((item) =>
            item.id === args.education_item.id ? args.education_item : item,
          );

          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { education: updatedEducation },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully updated education item in CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'education',
            content: updatedCv.preview_content.education,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully updated the education item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in UpdateEducationItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update education item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(UpdateEducationItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
