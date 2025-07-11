import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/common/dto/ui-action.dto';

const UpdateSummaryToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  summary: z.string().describe('The new summary text for the CV.'),
});

type UpdateSummaryToolType = z.infer<typeof UpdateSummaryToolSchema>;

import { LoggerService } from 'src/logger/logger.service';
export class UpdateSummaryTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_summary',
      description: 'Use this tool to update the summary section of a CV.',
      schema: UpdateSummaryToolSchema,
      func: async (args: UpdateSummaryToolType) => {
        this.logger.log(
          `UpdateSummaryTool called with args: ${JSON.stringify(
            args,
          )} by user ${this.auth0UserId}`,
        );
        try {
          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { summary: args.summary },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully updated summary for CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = {
            type: 'UPDATE_CV_SECTION',
            payload: {
              section: 'summary',
              content: updatedCv.preview_content.summary,
            },
          };

          return JSON.stringify({
            uiAction,
            summary: `Successfully updated the summary.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in UpdateSummaryTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update summary. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(UpdateSummaryTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
