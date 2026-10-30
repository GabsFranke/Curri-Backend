import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
  ExperienceItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { randomUUID } from 'crypto';
import { BaseCvTool } from '../base-cv-tool';

const AddExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  experience_item: ExperienceItemSchema.omit({ id: true }).describe(
    'The new experience item to add.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Adding your experience at Google"',
    ),
});

type AddExperienceItemToolType = z.infer<typeof AddExperienceItemToolSchema>;

export class AddExperienceItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'add_experience_item',
      description: 'Use this tool to add an experience item to a CV.',
      schema: AddExperienceItemToolSchema,
    });
  }

  protected async executeOperation(
    args: AddExperienceItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }

    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;
    const newExperienceItem = {
      ...args.experience_item,
      id: randomUUID(),
    };

    const updatedExperience = [
      ...(cvContent.experience || []),
      newExperienceItem,
    ];

    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { experience: updatedExperience } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully added experience item to CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'experience',
      content: (updatedCv.preview_content as CvPreviewContentType)?.experience,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully added the new experience item.`,
    };
  }
}
