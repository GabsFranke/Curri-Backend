import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
  EducationItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateEducationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  education_item: EducationItemSchema.describe(
    'The updated education item. The `id` field is required.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your education at Stanford University"',
    ),
});

type UpdateEducationItemToolType = z.infer<
  typeof UpdateEducationItemToolSchema
>;

export class UpdateEducationItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_education_item',
      description: 'Use this tool to update an education item in a CV.',
      schema: UpdateEducationItemToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateEducationItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const { cvId, education_item } = args;
    const { id: itemId } = education_item;

    if (!itemId) {
      return {
        summary:
          'Error: The `id` of the education_item is required for an update operation.',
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

    if (!this.itemExists(cvContent.education, itemId)) {
      return {
        summary: `Error: Education item with ID ${itemId} not found. Cannot update.`,
      };
    }

    const updatedEducation = (cvContent.education || []).map((item) =>
      item.id === itemId ? education_item : item,
    );

    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { education: updatedEducation } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated education item in CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'education',
      content: (updatedCv.preview_content as CvPreviewContentType)?.education,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the education item.`,
    };
  }
}
