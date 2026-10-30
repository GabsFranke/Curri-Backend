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

const UpdateAboutMeToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  about_me: CvPreviewContentSchema.shape.about_me.describe(
    'The new about me object for the CV.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your personal details"',
    ),
});

type UpdateAboutMeToolType = z.infer<typeof UpdateAboutMeToolSchema>;

export class UpdateAboutMeTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_about_me',
      description:
        'Use this tool to update the personal details section of a CV.',
      schema: UpdateAboutMeToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateAboutMeToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { about_me: args.about_me } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated personal details for CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'about_me',
      content: (updatedCv.preview_content as CvPreviewContentType)?.about_me,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the personal details section.`,
    };
  }
}
