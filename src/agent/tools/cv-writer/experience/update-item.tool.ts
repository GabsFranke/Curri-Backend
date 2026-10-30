import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
  ExperienceItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  experience_item: ExperienceItemSchema.describe(
    'The updated experience item. The `id` field is required.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your experience at Google"',
    ),
});

type UpdateExperienceItemToolType = z.infer<
  typeof UpdateExperienceItemToolSchema
>;

export class UpdateExperienceItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_experience_item',
      description: 'Use this tool to update an experience item in a CV.',
      schema: UpdateExperienceItemToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateExperienceItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const { cvId, experience_item } = args;
    const { id: itemId } = experience_item;

    if (!itemId) {
      return {
        summary:
          'Error: The `id` of the experience_item is required for an update operation.',
      };
    }

    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }
    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;

    if (!this.itemExists(cvContent.experience, itemId)) {
      return {
        summary: `Error: Experience item with ID ${itemId} not found. Cannot update.`,
      };
    }

    const updatedExperience = (cvContent.experience || []).map((item) =>
      item.id === itemId ? experience_item : item,
    );

    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { experience: updatedExperience } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated experience item in CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'experience',
      content: (updatedCv.preview_content as CvPreviewContentType)?.experience,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the experience item.`,
    };
  }
}
