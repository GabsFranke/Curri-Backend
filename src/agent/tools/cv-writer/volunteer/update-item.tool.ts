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
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateVolunteerExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  volunteer_experience_item: VolunteerExperienceItemSchema.describe(
    'The updated volunteer experience item. The `id` field is required.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your volunteer work at Red Cross"',
    ),
});

type UpdateVolunteerExperienceItemToolType = z.infer<
  typeof UpdateVolunteerExperienceItemToolSchema
>;

export class UpdateVolunteerExperienceItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_volunteer_experience_item',
      description:
        'Use this tool to update a volunteer experience item in a CV.',
      schema: UpdateVolunteerExperienceItemToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateVolunteerExperienceItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const { cvId, volunteer_experience_item } = args;
    const { id: itemId } = volunteer_experience_item;

    if (!itemId) {
      return {
        summary:
          'Error: The `id` of the volunteer_experience_item is required for an update operation.',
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

    if (!this.itemExists(cvContent.volunteer_experience, itemId)) {
      return {
        summary: `Error: Volunteer experience item with ID ${itemId} not found. Cannot update.`,
      };
    }

    const updatedVolunteerExperience = (
      cvContent.volunteer_experience || []
    ).map((item) => (item.id === itemId ? volunteer_experience_item : item));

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
      summary: `Successfully updated the volunteer experience item.`,
    };
  }
}
