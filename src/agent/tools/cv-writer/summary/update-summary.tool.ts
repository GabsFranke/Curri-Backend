import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateSummaryToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  summary: z.string().describe('The new summary text for the CV.'),
});

type UpdateSummaryToolType = z.infer<typeof UpdateSummaryToolSchema>;

export class UpdateSummaryTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, {
      name: 'update_summary',
      description: 'Use this tool to update the summary section of a CV.',
      schema: UpdateSummaryToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateSummaryToolType,
  ): Promise<string> {
    const result = await this.cvService.updateCvSection(
      this.auth0UserId,
      args.cvId,
      { summary: args.summary },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;

    const uiAction = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'summary',
      content: updatedCv.preview_content.summary,
    });

    return JSON.stringify({
      uiAction,
      summary: `Successfully updated the summary.`,
    });
  }
}
