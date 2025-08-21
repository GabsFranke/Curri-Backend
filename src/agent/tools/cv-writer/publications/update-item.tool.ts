import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  PublicationItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { LoggerService } from 'src/logger/logger.service';

const UpdatePublicationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  publication_item: PublicationItemSchema.describe(
    'The updated publication item. The `id` field is required.',
  ),
});

type UpdatePublicationItemToolType = z.infer<
  typeof UpdatePublicationItemToolSchema
>;

export class UpdatePublicationItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_publication_item',
      description: 'Use this tool to update a publication item in a CV.',
      schema: UpdatePublicationItemToolSchema,
      func: async (args: UpdatePublicationItemToolType) => {
        this.logger.log(
          `UpdatePublicationItemTool called with args: ${JSON.stringify(
            args,
          )} by user ${this.auth0UserId}`,
        );
        try {
          const cvResult = await this.cvService.getCvPreviewContent(
            this.auth0UserId,
            args.cvId,
          );

          if (!cvResult.success) {
            throw cvResult.error;
          }
          const cvContent = cvResult.data as z.infer<
            typeof CvPreviewContentSchema
          >;

          const updatedPublications = (cvContent.publications || []).map(
            (item) =>
              item.id === args.publication_item.id
                ? args.publication_item
                : item,
          );

          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { publications: updatedPublications },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully updated publication item in CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'publications',
            content: updatedCv.preview_content.publications,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully updated the publication item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in UpdatePublicationItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update publication item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(UpdatePublicationItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
