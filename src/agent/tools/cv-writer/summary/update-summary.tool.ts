import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';
import { CvPreviewContentType } from 'src/agent/schemas';

const UpdateSummaryToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  summary: z.string().describe('The new summary text for the CV.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your professional summary"',
    ),
});

type UpdateSummaryToolType = z.infer<typeof UpdateSummaryToolSchema>;

export class UpdateSummaryTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_summary',
      description: 'Use this tool to update the summary section of a CV.',
      schema: UpdateSummaryToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateSummaryToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { summary: args.summary } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;

    const uiAction = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'summary',
      content: (updatedCv.preview_content as CvPreviewContentType)?.summary,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the summary.`,
    };
  }
}
