import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
  SkillCategorySchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateSkillCategoryToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  skill_category: SkillCategorySchema.describe(
    'The updated skill category. The `id` field is required.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your programming skills category"',
    ),
});

type UpdateSkillCategoryToolType = z.infer<
  typeof UpdateSkillCategoryToolSchema
>;

export class UpdateSkillCategoryTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_skill_category',
      description: 'Use this tool to update a skill category in a CV.',
      schema: UpdateSkillCategoryToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateSkillCategoryToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }
    const cvContent =
      (cvResult.data as z.infer<typeof CvPreviewContentSchema>) || {};

    const currentSkills = cvContent.skills || { categorized: [] };
    const updatedCategorized = (currentSkills.categorized || []).map((item) =>
      item.id === args.skill_category.id ? args.skill_category : item,
    );

    const updatedSkills = {
      ...currentSkills,
      categorized: updatedCategorized,
    };

    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { skills: updatedSkills } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated skill category in CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'skills',
      content: (updatedCv.preview_content as CvPreviewContentType)?.skills,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the skill category.`,
    };
  }
}
