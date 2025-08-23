import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { CvPreviewContentSchema } from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateAboutMeToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  about_me: CvPreviewContentSchema.shape.about_me.describe(
    'The new about me object for the CV.',
  ),
});

type UpdateAboutMeToolType = z.infer<typeof UpdateAboutMeToolSchema>;

export class UpdateAboutMeTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, {
      name: 'update_about_me',
      description:
        'Use this tool to update the personal details section of a CV.',
      schema: UpdateAboutMeToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateAboutMeToolType,
  ): Promise<string> {
    const result = await this.cvService.updateCvSection(
      this.auth0UserId,
      args.cvId,
      { about_me: args.about_me },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated personal details for CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'about_me',
      content: updatedCv.preview_content.about_me,
    });

    return JSON.stringify({
      uiAction,
      summary: `Successfully updated the personal details section.`,
    });
  }
}
