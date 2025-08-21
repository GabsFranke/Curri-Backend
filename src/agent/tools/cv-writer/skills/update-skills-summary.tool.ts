import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto, UiActionType } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

const UpdateSkillsSummaryToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  summary_text: z
    .string()
    .describe('The new summary text for the skills section.'),
});

type UpdateSkillsSummaryToolType = z.infer<
  typeof UpdateSkillsSummaryToolSchema
>;

import { LoggerService } from 'src/logger/logger.service';
export class UpdateSkillsSummaryTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_skills_summary',
      description:
        'Use this tool to update the summary text of the skills section of a CV.',
      schema: UpdateSkillsSummaryToolSchema,
      func: async (args: UpdateSkillsSummaryToolType) => {
        this.logger.log(
          `UpdateSkillsSummaryTool called with args: ${JSON.stringify(
            args,
          )} by user ${this.auth0UserId}`,
        );
        try {
          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { skills: { summary_text: args.summary_text } },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully updated skills summary for CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'skills',
            content: updatedCv.preview_content.skills,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully updated the skills summary.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in UpdateSkillsSummaryTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update skills summary. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(UpdateSkillsSummaryTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
