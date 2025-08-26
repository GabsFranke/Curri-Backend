import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  SkillCategorySchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { v4 as uuidv4 } from 'uuid';
import { BaseCvTool } from '../base-cv-tool';

const AddSkillCategoryToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  skill_category: SkillCategorySchema.omit({ id: true }).describe(
    'The new skill category to add.',
  ),
});

type AddSkillCategoryToolType = z.infer<typeof AddSkillCategoryToolSchema>;

export class AddSkillCategoryTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, {
      name: 'add_skill_category',
      description: 'Use this tool to add a skill category to a CV.',
      schema: AddSkillCategoryToolSchema,
    });
  }

  protected async executeOperation(
    args: AddSkillCategoryToolType,
  ): Promise<string> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }

    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;
    const newSkillCategory = {
      ...args.skill_category,
      id: uuidv4(),
    };

    const updatedSkills = {
      ...cvContent.skills,
      categorized: [...(cvContent.skills.categorized || []), newSkillCategory],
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
      cvId: args.cvId,
      section: 'skills',
      content: updatedCv.preview_content.skills,
    });

    return JSON.stringify({
      uiAction,
      summary: `Successfully added the new skill category.`,
    });
  }
}
