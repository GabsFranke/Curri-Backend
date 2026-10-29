import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { CvPreviewContentType } from 'src/agent/schemas';

const UpdateSkillsSummaryToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  summary_text: z
    .string()
    .describe('The new summary text for the skills section.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your skills summary"',
    ),
});

type UpdateSkillsSummaryToolType = z.infer<
  typeof UpdateSkillsSummaryToolSchema
>;

export class UpdateSkillsSummaryTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_skills_summary',
      description:
        'Use this tool to update the summary text of the skills section of a CV.',
      schema: UpdateSkillsSummaryToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateSkillsSummaryToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { skills: { summary_text: args.summary_text } } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'skills',
      content: (updatedCv.preview_content as CvPreviewContentType)?.skills,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the skills summary.`,
    };
  }
}
