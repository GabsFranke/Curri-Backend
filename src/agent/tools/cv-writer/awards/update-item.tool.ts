import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  AwardItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateAwardItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  award_item: AwardItemSchema.describe(
    'The updated award item. The `id` field is required.',
  ),
});

type UpdateAwardItemToolType = z.infer<typeof UpdateAwardItemToolSchema>;

export class UpdateAwardItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, {
      name: 'update_award_item',
      description: 'Use this tool to update an award item in a CV.',
      schema: UpdateAwardItemToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateAwardItemToolType,
  ): Promise<string> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }
    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;

    const updatedAwards = (cvContent.awards || []).map((item) =>
      item.id === args.award_item.id ? args.award_item : item,
    );

    const result = await this.cvService.updateCvSection(
      this.auth0UserId,
      args.cvId,
      { awards: updatedAwards },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated award item in CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'awards',
      content: updatedCv.preview_content.awards,
    });

    return JSON.stringify({
      uiAction,
      summary: `Successfully updated the award item.`,
    });
  }
}
