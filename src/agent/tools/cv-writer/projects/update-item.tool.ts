import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
  ProjectItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const UpdateProjectItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  project_item: ProjectItemSchema.describe(
    'The updated project item. The `id` field is required.',
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your project: E-commerce Platform"',
    ),
});

type UpdateProjectItemToolType = z.infer<typeof UpdateProjectItemToolSchema>;

export class UpdateProjectItemTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_project_item',
      description: 'Use this tool to update a project item in a CV.',
      schema: UpdateProjectItemToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateProjectItemToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const { cvId, project_item } = args;
    const { id: itemId } = project_item;

    if (!itemId) {
      return {
        summary:
          'Error: The `id` of the project_item is required for an update operation.',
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

    if (!this.itemExists(cvContent.projects, itemId)) {
      return {
        summary: `Error: Project item with ID ${itemId} not found. Cannot update.`,
      };
    }

    const updatedProjects = (cvContent.projects || []).map((item) =>
      item.id === itemId ? project_item : item,
    );

    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      { preview_content: { projects: updatedProjects } },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated project item in CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'projects',
      content: (updatedCv.preview_content as CvPreviewContentType)?.projects,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the project item.`,
    };
  }
}
