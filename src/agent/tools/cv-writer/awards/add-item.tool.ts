import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  AwardItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { v4 as uuidv4 } from 'uuid';
import { LoggerService } from 'src/logger/logger.service';

const AddAwardItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  award_item: AwardItemSchema.omit({ id: true }).describe(
    'The new award item to add.',
  ),
});

type AddAwardItemToolType = z.infer<typeof AddAwardItemToolSchema>;

export class AddAwardItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'add_award_item',
      description: 'Use this tool to add an award item to a CV.',
      schema: AddAwardItemToolSchema,
      func: async (args: AddAwardItemToolType) => {
        this.logger.log(
          `AddAwardItemTool called with args: ${JSON.stringify(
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
          const newAwardItem = {
            ...args.award_item,
            id: uuidv4(),
          };

          const updatedAwards = [...(cvContent.awards || []), newAwardItem];

          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { awards: updatedAwards },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully added award item to CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'awards',
            content: updatedCv.preview_content.awards,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully added the new award item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in AddAwardItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to add award item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(AddAwardItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
