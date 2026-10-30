import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CertificationItemSchema,
  CvPreviewContentType,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateCertificationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  certification_item: CertificationItemSchema.describe(
    'The updated certification item. The `id` field is required.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your AWS certification"',
    ),
});

type UpdateCertificationItemToolType = z.infer<
  typeof UpdateCertificationItemToolSchema
>;

export class UpdateCertificationItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_certification_item',
      description: 'Use this tool to update a certification item in a CV.',
      schema: UpdateCertificationItemToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateCertificationItemToolType,
  ): Promise<{
    summary: string;
    uiAction?: UiActionDto;
  }> {
    const { cvId, certification_item } = args;
    const { id: itemId } = certification_item;

    if (!itemId) {
      return {
        summary:
          'Error: The `id` of the certification_item is required for an update operation.',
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

    if (!this.itemExists(cvContent.certifications, itemId)) {
      return {
        summary: `Error: Certification item with ID ${itemId} not found. Cannot update.`,
      };
    }

    const updatedCertifications = (cvContent.certifications || []).map(
      (item) => (item.id === itemId ? certification_item : item),
    );

    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { certifications: updatedCertifications } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated certification item in CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'certifications',
      content: (updatedCv.preview_content as CvPreviewContentType)
        ?.certifications,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the certification item.`,
    };
  }
}
