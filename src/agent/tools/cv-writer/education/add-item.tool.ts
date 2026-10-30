import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
  EducationItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { randomUUID } from 'crypto';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const AddEducationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  education_item: EducationItemSchema.omit({ id: true }).describe(
    'The new education item to add.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Adding your education at Stanford University"',
    ),
});

type AddEducationItemToolType = z.infer<typeof AddEducationItemToolSchema>;

export class AddEducationItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'add_education_item',
      description: 'Use this tool to add an education item to a CV.',
      schema: AddEducationItemToolSchema,
    });
  }

  protected async executeOperation(
    args: AddEducationItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }
    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;
    const newEducationItem = {
      ...args.education_item,
      id: randomUUID(),
    };

    const updatedEducation = [...(cvContent.education || []), newEducationItem];

    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { education: updatedEducation } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully added education item to CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'education',
      content: (updatedCv.preview_content as CvPreviewContentType)?.education,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully added the new education item.`,
    };
  }
}
