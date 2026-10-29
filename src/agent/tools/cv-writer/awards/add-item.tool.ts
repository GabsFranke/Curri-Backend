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
import { randomUUID } from 'crypto';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const AddAwardItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  award_item: AwardItemSchema.omit({ id: true }).describe(
    'The new award item to add.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Adding your Employee of the Year award"',
    ),
});

type AddAwardItemToolType = z.infer<typeof AddAwardItemToolSchema>;

export class AddAwardItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'add_award_item',
      description: 'Use this tool to add an award item to a CV.',
      schema: AddAwardItemToolSchema,
    });
  }

  protected async executeOperation(
    args: AddAwardItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }
    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;
    const newAwardItem = {
      ...args.award_item,
      id: randomUUID(),
    };

    const updatedAwards = [...(cvContent.awards || []), newAwardItem];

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
      `Successfully added award item to CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'awards',
      content: (updatedCv.preview_content as CvPreviewContentType)?.awards,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully added the new award item.`,
    };
  }
}
