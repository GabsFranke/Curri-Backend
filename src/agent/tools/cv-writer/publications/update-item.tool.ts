import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
  PublicationItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdatePublicationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  publication_item: PublicationItemSchema.describe(
    'The updated publication item. The `id` field is required.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your research publication"',
    ),
});

type UpdatePublicationItemToolType = z.infer<
  typeof UpdatePublicationItemToolSchema
>;

export class UpdatePublicationItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_publication_item',
      description: 'Use this tool to update a publication item in a CV.',
      schema: UpdatePublicationItemToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdatePublicationItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const { cvId, publication_item } = args;
    const { id: itemId } = publication_item;

    if (!itemId) {
      return {
        summary:
          'Error: The `id` of the publication_item is required for an update operation.',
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

    if (!this.itemExists(cvContent.publications, itemId)) {
      return {
        summary: `Error: Publication item with ID ${itemId} not found. Cannot update.`,
      };
    }

    const updatedPublications = (cvContent.publications || []).map((item) =>
      item.id === itemId ? publication_item : item,
    );

    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { publications: updatedPublications } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated publication item in CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'publications',
      content: (updatedCv.preview_content as CvPreviewContentType)
        ?.publications,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the publication item.`,
    };
  }
}
