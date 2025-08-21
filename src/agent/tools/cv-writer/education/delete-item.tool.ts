import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { CvPreviewContentSchema } from 'src/agent/schemas/cv-preview-content.schema';
import { LoggerService } from 'src/logger/logger.service';

const DeleteEducationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  item_id: z.string().describe('The ID of the education item to delete.'),
});

type DeleteEducationItemToolType = z.infer<
  typeof DeleteEducationItemToolSchema
>;

export class DeleteEducationItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'delete_education_item',
      description: 'Use this tool to delete an education item from a CV.',
      schema: DeleteEducationItemToolSchema,
      func: async (args: DeleteEducationItemToolType) => {
        this.logger.log(
          `DeleteEducationItemTool called with args: ${JSON.stringify(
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

          const originalEducation = cvContent.education || [];
          const itemToDelete = originalEducation.find(
            (item) => item.id === args.item_id,
          );

          if (!itemToDelete) {
            return JSON.stringify({
              summary: `Error: Education item with ID ${args.item_id} not found.`,
            });
          }

          const updatedEducation = originalEducation.filter(
            (item) => item.id !== args.item_id,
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
            `Successfully deleted education item from CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'education',
            content: updatedCv.preview_content.education,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully deleted the education item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in DeleteEducationItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to delete education item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(DeleteEducationItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
