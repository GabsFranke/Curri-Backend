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
import { LoggerService } from 'src/logger/logger.service';

const UpdateCertificationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  certification_item: CertificationItemSchema.describe(
    'The updated certification item. The `id` field is required.',
  ),
});

type UpdateCertificationItemToolType = z.infer<
  typeof UpdateCertificationItemToolSchema
>;

export class UpdateCertificationItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_certification_item',
      description: 'Use this tool to update a certification item in a CV.',
      schema: UpdateCertificationItemToolSchema,
      func: async (args: UpdateCertificationItemToolType) => {
        this.logger.log(
          `UpdateCertificationItemTool called with args: ${JSON.stringify(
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

          const updatedCertifications = (cvContent.certifications || []).map(
            (item) =>
              item.id === args.certification_item.id
                ? args.certification_item
                : item,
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
            `Successfully updated certification item in CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'certifications',
            content: updatedCv.preview_content.certifications,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully updated the certification item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in UpdateCertificationItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update certification item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(UpdateCertificationItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
