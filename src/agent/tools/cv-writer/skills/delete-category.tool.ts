import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { CvPreviewContentSchema } from 'src/agent/schemas/cv-preview-content.schema';
import { LoggerService } from 'src/logger/logger.service';

const DeleteSkillCategoryToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  item_id: z.string().describe('The ID of the skill category to delete.'),
});

type DeleteSkillCategoryToolType = z.infer<
  typeof DeleteSkillCategoryToolSchema
>;

export class DeleteSkillCategoryTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'delete_skill_category',
      description: 'Use this tool to delete a skill category from a CV.',
      schema: DeleteSkillCategoryToolSchema,
      func: async (args: DeleteSkillCategoryToolType) => {
        this.logger.log(
          `DeleteSkillCategoryTool called with args: ${JSON.stringify(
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

          const updatedCategorized = (
            cvContent.skills.categorized || []
          ).filter((item) => item.id !== args.item_id);

          const updatedSkills = {
            ...cvContent.skills,
            categorized: updatedCategorized,
          };

          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { skills: updatedSkills },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully deleted skill category from CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'skills',
            content: updatedCv.preview_content.skills,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully deleted the skill category.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in DeleteSkillCategoryTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to delete skill category. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(DeleteSkillCategoryTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
