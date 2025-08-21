import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto, UiActionType } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { CvPreviewContentSchema } from 'src/agent/schemas/cv-preview-content.schema';
import { LoggerService } from 'src/logger/logger.service';

const DeletePublicationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  item_id: z.string().describe('The ID of the publication item to delete.'),
});

type DeletePublicationItemToolType = z.infer<
  typeof DeletePublicationItemToolSchema
>;

export class DeletePublicationItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'delete_publication_item',
      description: 'Use this tool to delete a publication item from a CV.',
      schema: DeletePublicationItemToolSchema,
      func: async (args: DeletePublicationItemToolType) => {
        this.logger.log(
          `DeletePublicationItemTool called with args: ${JSON.stringify(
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

          const originalPublications = cvContent.publications || [];
          const itemToDelete = originalPublications.find(
            (item) => item.id === args.item_id,
          );

          if (!itemToDelete) {
            return JSON.stringify({
              summary: `Error: Publications item with ID ${args.item_id} not found.`,
            });
          }

          const updatedPublications = originalPublications.filter(
            (item) => item.id !== args.item_id,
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
            `Successfully deleted publication item from CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'publications',
            content: updatedCv.preview_content.publications,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully deleted the publication item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in DeletePublicationItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to delete publication item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(DeletePublicationItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
