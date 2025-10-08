import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
  LanguageItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { v4 as uuidv4 } from 'uuid';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const AddLanguageItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  language_item: LanguageItemSchema.omit({ id: true }).describe(
    'The new language item to add.',
  ),
});

type AddLanguageItemToolType = z.infer<typeof AddLanguageItemToolSchema>;

export class AddLanguageItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, {
      name: 'add_language_item',
      description: 'Use this tool to add a language item to a CV.',
      schema: AddLanguageItemToolSchema,
    });
  }

  protected async executeOperation(
    args: AddLanguageItemToolType,
  ): Promise<string> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }
    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;
    const newLanguageItem = {
      ...args.language_item,
      id: uuidv4(),
    };

    const updatedLanguages = [...(cvContent.languages || []), newLanguageItem];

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
      `Successfully added language item to CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'languages',
      content: (updatedCv.preview_content as CvPreviewContentType)?.languages,
    });

    return JSON.stringify({
      uiAction,
      summary: `Successfully added the new language item.`,
    });
  }
}
