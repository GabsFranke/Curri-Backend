import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const OptionalCvSectionEnum = z.enum([
  'projects',
  'certifications',
  'awards',
  'publications',
  'volunteer_experience',
  'languages',
]);

const DeleteCvSectionToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  section_name: OptionalCvSectionEnum.describe(
    'The name of the optional CV section to delete.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Removing the projects section from your CV"',
    ),
});

type DeleteCvSectionToolType = z.infer<typeof DeleteCvSectionToolSchema>;

export class DeleteCvSectionTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'delete_cv_section',
      description: 'Use this tool to delete an optional section from a CV.',
      schema: DeleteCvSectionToolSchema,
    });
  }

  protected async executeOperation(
    args: DeleteCvSectionToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const updates = { [args.section_name]: undefined };
    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      updates,
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully deleted section ${args.section_name} for CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: args.section_name,
      content: undefined,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully deleted the ${args.section_name} section.`,
    };
  }
}
