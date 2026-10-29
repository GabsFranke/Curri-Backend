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

const DeleteVolunteerExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  item_id: z
    .string()
    .describe('The ID of the volunteer experience item to delete.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Removing your volunteer work at Red Cross"',
    ),
});

type DeleteVolunteerExperienceItemToolType = z.infer<
  typeof DeleteVolunteerExperienceItemToolSchema
>;

export class DeleteVolunteerExperienceItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'delete_volunteer_experience_item',
      description:
        'Use this tool to delete a volunteer experience item from a CV.',
      schema: DeleteVolunteerExperienceItemToolSchema,
    });
  }

  protected async executeOperation(
    args: DeleteVolunteerExperienceItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }
    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;

    const originalVolunteerExperience = cvContent.volunteer_experience || [];
    const itemToDelete = originalVolunteerExperience.find(
      (item) => item.id === args.item_id,
    );

    if (!itemToDelete) {
      return {
        summary: `Error: Volunteer experience item with ID ${args.item_id} not found.`,
      };
    }

    const updatedVolunteerExperience = originalVolunteerExperience.filter(
      (item) => item.id !== args.item_id,
    );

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
      summary: `Successfully deleted the volunteer experience item.`,
    };
  }
}
