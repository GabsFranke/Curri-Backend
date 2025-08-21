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
import { v4 as uuidv4 } from 'uuid';
import { LoggerService } from 'src/logger/logger.service';

const AddSkillCategoryToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  skill_category: SkillCategorySchema.omit({ id: true }).describe(
    'The new skill category to add.',
  ),
});

type AddSkillCategoryToolType = z.infer<typeof AddSkillCategoryToolSchema>;

export class AddSkillCategoryTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'add_skill_category',
      description: 'Use this tool to add a skill category to a CV.',
      schema: AddSkillCategoryToolSchema,
      func: async (args: AddSkillCategoryToolType) => {
        this.logger.log(
          `AddSkillCategoryTool called with args: ${JSON.stringify(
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
          const newSkillCategory = {
            ...args.skill_category,
            id: uuidv4(),
          };

          const updatedSkills = {
            ...cvContent.skills,
            categorized: [
              ...(cvContent.skills.categorized || []),
              newSkillCategory,
            ],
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
            `Successfully added skill category to CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'skills',
            content: updatedCv.preview_content.skills,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully added the new skill category.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in AddSkillCategoryTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to add skill category. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(AddSkillCategoryTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
