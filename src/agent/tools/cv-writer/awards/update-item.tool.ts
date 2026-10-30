import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  AwardItemSchema,
  CvPreviewContentType,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateAwardItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  award_item: AwardItemSchema.describe(
    'The updated award item. The `id` field is required.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your Employee of the Year award"',
    ),
});

type UpdateAwardItemToolType = z.infer<typeof UpdateAwardItemToolSchema>;

export class UpdateAwardItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_award_item',
      description: 'Use this tool to update an award item in a CV.',
      schema: UpdateAwardItemToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateAwardItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const { cvId, award_item } = args;
    const { id: itemId } = award_item;

    if (!itemId) {
      return {
        summary:
          'Error: The `id` of the award_item is required for an update operation.',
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

    if (!this.itemExists(cvContent.awards, itemId)) {
      return {
        summary: `Error: Award item with ID ${itemId} not found. Cannot update.`,
      };
    }

    const updatedAwards = (cvContent.awards || []).map((item) =>
      item.id === itemId ? award_item : item,
    );

    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { awards: updatedAwards } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated award item in CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'awards',
      content: (updatedCv.preview_content as CvPreviewContentType)?.awards,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the award item.`,
    };
  }
}
