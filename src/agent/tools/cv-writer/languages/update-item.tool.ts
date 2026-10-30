import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
  LanguageItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateLanguageItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  language_item: LanguageItemSchema.describe(
    'The updated language item. The `id` field is required.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your Spanish proficiency"',
    ),
});

type UpdateLanguageItemToolType = z.infer<typeof UpdateLanguageItemToolSchema>;

export class UpdateLanguageItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_language_item',
      description: 'Use this tool to update a language item in a CV.',
      schema: UpdateLanguageItemToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateLanguageItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const { cvId, language_item } = args;
    const { id: itemId } = language_item;

    if (!itemId) {
      return {
        summary:
          'Error: The `id` of the language_item is required for an update operation.',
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

    if (!this.itemExists(cvContent.languages, itemId)) {
      return {
        summary: `Error: Language item with ID ${itemId} not found. Cannot update.`,
      };
    }

    const updatedLanguages = (cvContent.languages || []).map((item) =>
      item.id === itemId ? language_item : item,
    );

    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { languages: updatedLanguages } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated language item in CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'languages',
      content: (updatedCv.preview_content as CvPreviewContentType)?.languages,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the language item.`,
    };
  }
}
