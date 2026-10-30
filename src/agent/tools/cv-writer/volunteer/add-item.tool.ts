import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
  VolunteerExperienceItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { randomUUID } from 'crypto';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const AddVolunteerExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  volunteer_experience_item: VolunteerExperienceItemSchema.omit({
    id: true,
  }).describe('The new volunteer experience item to add.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Adding your volunteer work at Red Cross"',
    ),
});

type AddVolunteerExperienceItemToolType = z.infer<
  typeof AddVolunteerExperienceItemToolSchema
>;

export class AddVolunteerExperienceItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'add_volunteer_experience_item',
      description: 'Use this tool to add a volunteer experience item to a CV.',
      schema: AddVolunteerExperienceItemToolSchema,
    });
  }

  protected async executeOperation(
    args: AddVolunteerExperienceItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }
    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;
    const newVolunteerExperienceItem = {
      ...args.volunteer_experience_item,
      id: randomUUID(),
    };

    const updatedVolunteerExperience = [
      ...(cvContent.volunteer_experience || []),
      newVolunteerExperienceItem,
    ];

    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { volunteer_experience: updatedVolunteerExperience } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'volunteer_experience',
      content: (updatedCv.preview_content as CvPreviewContentType)
        ?.volunteer_experience,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully added the new volunteer experience item.`,
    };
  }
}
