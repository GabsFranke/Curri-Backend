import { z } from 'zod';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseCvTool } from '../base-cv-tool';
import { CvService } from 'src/cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { CvOperationQueueService } from 'src/agent/services/cv-operation-queue.service';

const UpdateSectionTitleToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  sectionKey: z
    .string()
    .describe(
      'The key of the section to update (e.g., "experience", "education").',
    ),
  newTitle: z.string().describe('The new title for the section.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating the experience section title"',
    ),
});

type UpdateSectionTitleToolType = z.infer<typeof UpdateSectionTitleToolSchema>;

export class UpdateSectionTitleTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, thumbnailDebounceService, {
      name: 'update_section_title',
      description:
        'Use this tool to update the title of a specific section in a CV.',
      schema: UpdateSectionTitleToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateSectionTitleToolType,
  ): Promise<{ summary: string; uiAction?: UiActionDto }> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }

    // No need to fetch existing data, just send the update payload
    const result = await this.cvService.patchCvContent(
      this.auth0UserId,
      args.cvId,
      {
        section_metadata: {
          [args.sectionKey]: {
            title: args.newTitle,
          },
        },
      },
    );

    if (!result.success) {
      throw result.error;
    }

    const updatedCv = result.data;
    this.logger.log(
      `Successfully updated section title for '${args.sectionKey}' in CV with ID: ${updatedCv.id}`,
    );

    const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
      cvId: args.cvId,
      section: 'section_metadata',
      content: updatedCv.section_metadata,
      updated_at: updatedCv.updated_at.toISOString(),
    });

    return {
      uiAction,
      summary: `Successfully updated the section title for '${args.sectionKey}' to '${args.newTitle}'.`,
    };
  }
}
