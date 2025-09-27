import { z } from 'zod';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  SectionMetadataType,
} from 'src/agent/schemas/cv-preview-content.schema';
import { BaseCvTool } from '../base-cv-tool';
import { CvService } from 'src/cv/cv.service';
import { CvOperationQueueService } from 'src/agent/services/cv-operation-queue.service';

const UpdateSectionTitleToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  sectionKey: z
    .string()
    .describe(
      'The key of the section to update (e.g., "experience", "education").',
    ),
  newTitle: z.string().describe('The new title for the section.'),
});

type UpdateSectionTitleToolType = z.infer<typeof UpdateSectionTitleToolSchema>;

export class UpdateSectionTitleTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    cvOperationQueue: CvOperationQueueService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, {
      name: 'update_section_title',
      description:
        'Use this tool to update the title of a specific section in a CV.',
      schema: UpdateSectionTitleToolSchema,
    });
  }

  protected async executeOperation(
    args: UpdateSectionTitleToolType,
  ): Promise<string> {
    const cvResult = await this.cvService.getCvPreviewContent(
      this.auth0UserId,
      args.cvId,
    );

    if (!cvResult.success) {
      throw cvResult.error;
    }

    const cvContent = cvResult.data as z.infer<typeof CvPreviewContentSchema>;
    const sectionMetadata =
      (cvContent.section_metadata as Record<string, SectionMetadataType>) || {};

    // Update the section title
    if (!sectionMetadata[args.sectionKey]) {
      sectionMetadata[args.sectionKey] = { title: args.newTitle };
    } else {
      sectionMetadata[args.sectionKey].title = args.newTitle;
    }

    const result = await this.cvService.updateCvSection(
      this.auth0UserId,
      args.cvId,
      { section_metadata: sectionMetadata },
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
      content: updatedCv.preview_content.section_metadata,
    });

    return JSON.stringify({
      uiAction,
      summary: `Successfully updated the section title for '${args.sectionKey}' to '${args.newTitle}'.`,
    });
  }
}
