import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  SkillCategorySchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { LoggerService } from 'src/logger/logger.service';

const UpdateSkillCategoryToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  skill_category: SkillCategorySchema.describe(
    'The updated skill category. The `id` field is required.',
  ),
});

type UpdateSkillCategoryToolType = z.infer<
  typeof UpdateSkillCategoryToolSchema
>;

export class UpdateSkillCategoryTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_skill_category',
      description: 'Use this tool to update a skill category in a CV.',
      schema: UpdateSkillCategoryToolSchema,
      func: async (args: UpdateSkillCategoryToolType) => {
        this.logger.log(
          `UpdateSkillCategoryTool called with args: ${JSON.stringify(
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

          const updatedCategorized = (cvContent.skills.categorized || []).map(
            (item) =>
              item.id === args.skill_category.id ? args.skill_category : item,
          );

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
            `Successfully updated skill category in CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'skills',
            content: updatedCv.preview_content.skills,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully updated the skill category.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in UpdateSkillCategoryTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update skill category. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(UpdateSkillCategoryTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
