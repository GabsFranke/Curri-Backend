import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const DeleteExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  item_id: z.string().describe('The ID of the experience item to delete.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Removing your experience at Google"',
    ),
});

type DeleteExperienceItemToolType = z.infer<
  typeof DeleteExperienceItemToolSchema
>;

export class DeleteExperienceItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'delete_experience_item',
      description: 'Use this tool to delete an experience item from a CV.',
      schema: DeleteExperienceItemToolSchema,
    });
  }

  protected async executeOperation(
    args: DeleteExperienceItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }
    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;

    const originalExperience = cvContent.experience || [];
    const itemToDelete = originalExperience.find(
      (item) => item.id === args.item_id,
    );

    if (!itemToDelete) {
      return {
        summary: `Error: Experience item with ID ${args.item_id} not found.`,
      };
    }

    const updatedExperience = originalExperience.filter(
      (item) => item.id !== args.item_id,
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
      `Successfully deleted experience item from CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'experience',
      content: (updatedCv.preview_content as CvPreviewContentType)?.experience,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully deleted the experience item.`,
    };
  }
}
