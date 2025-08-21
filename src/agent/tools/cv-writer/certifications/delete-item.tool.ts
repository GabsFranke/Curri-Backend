import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { CvPreviewContentSchema } from 'src/agent/schemas/cv-preview-content.schema';
import { LoggerService } from 'src/logger/logger.service';

const DeleteCertificationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  item_id: z.string().describe('The ID of the certification item to delete.'),
});

type DeleteCertificationItemToolType = z.infer<
  typeof DeleteCertificationItemToolSchema
>;

export class DeleteCertificationItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'delete_certification_item',
      description: 'Use this tool to delete a certification item from a CV.',
      schema: DeleteCertificationItemToolSchema,
      func: async (args: DeleteCertificationItemToolType) => {
        this.logger.log(
          `DeleteCertificationItemTool called with args: ${JSON.stringify(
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

          const originalCertifications = cvContent.certifications || [];
          const itemToDelete = originalCertifications.find(
            (item) => item.id === args.item_id,
          );

          if (!itemToDelete) {
            return JSON.stringify({
              summary: `Error: Certifications item with ID ${args.item_id} not found.`,
            });
          }

          const updatedCertifications = originalCertifications.filter(
            (item) => item.id !== args.item_id,
          );

          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { certifications: updatedCertifications },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully deleted certification item from CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'certifications',
            content: updatedCv.preview_content.certifications,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully deleted the certification item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in DeleteCertificationItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to delete certification item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(DeleteCertificationItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
