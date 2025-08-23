import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  ExperienceItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateExperienceItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  experience_item: ExperienceItemSchema.describe(
    'The updated experience item. The `id` field is required.',
  ),
});

type UpdateExperienceItemToolType = z.infer<
  typeof UpdateExperienceItemToolSchema
>;

export class UpdateExperienceItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, {
      name: 'update_experience_item',
      description: 'Use this tool to update an experience item in a CV.',
      schema: UpdateExperienceItemToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateExperienceItemToolType,
  ): Promise<string> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }
    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;

    const updatedExperience = (cvContent.experience || []).map((item) =>
      item.id === args.experience_item.id ? args.experience_item : item,
    );

    const result = await this.cvService.updateCvSection(
      this.auth0UserId,
      args.cvId,
      { experience: updatedExperience },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated experience item in CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'experience',
      content: updatedCv.preview_content.experience,
    });

    return JSON.stringify({
      uiAction,
      summary: `Successfully updated the experience item.`,
    });
  }
}
