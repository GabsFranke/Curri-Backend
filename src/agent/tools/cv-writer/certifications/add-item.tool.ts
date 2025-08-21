import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  CertificationItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { v4 as uuidv4 } from 'uuid';
import { LoggerService } from 'src/logger/logger.service';

const AddCertificationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  certification_item: CertificationItemSchema.omit({ id: true }).describe(
    'The new certification item to add.',
  ),
});

type AddCertificationItemToolType = z.infer<
  typeof AddCertificationItemToolSchema
>;

export class AddCertificationItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'add_certification_item',
      description: 'Use this tool to add a certification item to a CV.',
      schema: AddCertificationItemToolSchema,
      func: async (args: AddCertificationItemToolType) => {
        this.logger.log(
          `AddCertificationItemTool called with args: ${JSON.stringify(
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
          const newCertificationItem = {
            ...args.certification_item,
            id: uuidv4(),
          };

          const updatedCertifications = [
            ...(cvContent.certifications || []),
            newCertificationItem,
          ];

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
            `Successfully added certification item to CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'certifications',
            content: updatedCv.preview_content.certifications,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully added the new certification item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in AddCertificationItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to add certification item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(AddCertificationItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
