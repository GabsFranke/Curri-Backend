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

const AddPublicationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  publication_item: PublicationItemSchema.omit({ id: true }).describe(
    'The new publication item to add.',
  ),
});

type AddPublicationItemToolType = z.infer<typeof AddPublicationItemToolSchema>;

export class AddPublicationItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'add_publication_item',
      description: 'Use this tool to add a publication item to a CV.',
      schema: AddPublicationItemToolSchema,
      func: async (args: AddPublicationItemToolType) => {
        this.logger.log(
          `AddPublicationItemTool called with args: ${JSON.stringify(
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
          const newPublicationItem = {
            ...args.publication_item,
            id: createUiAction('UPDATE_CV_SECTION').id,
          };

          const updatedPublications = [
            ...(cvContent.publications || []),
            newPublicationItem,
          ];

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
            `Successfully added publication item to CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'publications',
            content: updatedCv.preview_content.publications,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully added the new publication item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in AddPublicationItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to add publication item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(AddPublicationItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
