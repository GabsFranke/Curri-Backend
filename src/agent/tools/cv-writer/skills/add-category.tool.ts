import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
  SkillCategorySchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { randomUUID } from 'crypto';
import { BaseCvTool } from '../base-cv-tool';

const AddSkillCategoryToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  skill_category: SkillCategorySchema.omit({ id: true }).describe(
    'The new skill category to add.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Adding your programming skills"',
    ),
});

type AddSkillCategoryToolType = z.infer<typeof AddSkillCategoryToolSchema>;

export class AddSkillCategoryTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'add_skill_category',
      description: 'Use this tool to add a skill category to a CV.',
      schema: AddSkillCategoryToolSchema,
    });
  }

  protected async executeOperation(args: AddSkillCategoryToolType): Promise<{
    summary: string;
    uiAction?: UiActionDto;
    duplicate_detected?: boolean;
    existing_category_id?: string;
    suggestion?: string;
  }> {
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

    // Check for duplicate category name
    const categoryName = args.skill_category.category_name;
    const existingCategory = currentSkills.categorized?.find(
      (cat) => cat.category_name === categoryName,
    );

    if (existingCategory) {
      this.logger.warn(
        `Duplicate skill category detected: "${categoryName}" already exists in CV ${args.cvId}`,
      );

      return {
        summary: `Skill category "${categoryName}" already exists in this CV. Use update_skill_category to modify it instead.`,
        duplicate_detected: true,
        existing_category_id: existingCategory.id,
        suggestion:
          'Use update_skill_category tool to modify existing categories',
      };
    }

    const newSkillCategory = {
      ...args.skill_category,
      id: randomUUID(),
    };

    const updatedSkills = {
      ...currentSkills,
      categorized: [...(currentSkills.categorized || []), newSkillCategory],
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
      `Successfully added skill category to CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'skills',
      content: (updatedCv.preview_content as CvPreviewContentType)?.skills,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully added the new skill category.`,
    };
  }
}
