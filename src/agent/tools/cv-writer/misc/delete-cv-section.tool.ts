import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { LoggerService } from 'src/logger/logger.service';

const OptionalCvSectionEnum = z.enum([
  'projects',
  'certifications',
  'awards',
  'publications',
  'volunteer_experience',
  'languages',
]);

const DeleteCvSectionToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  section_name: OptionalCvSectionEnum.describe(
    'The name of the optional CV section to delete.',
  ),
});

type DeleteCvSectionToolType = z.infer<typeof DeleteCvSectionToolSchema>;

export class DeleteCvSectionTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'delete_cv_section',
      description: 'Use this tool to delete an optional section from a CV.',
      schema: DeleteCvSectionToolSchema,
      func: async (args: DeleteCvSectionToolType) => {
        this.logger.log(
          `DeleteCvSectionTool called with args: ${JSON.stringify(
            args,
          )} by user ${this.auth0UserId}`,
        );
        try {
          const updates = { [args.section_name]: undefined };
          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            updates,
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully deleted section ${args.section_name} for CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: args.section_name,
            content: undefined,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully deleted the ${args.section_name} section.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in DeleteCvSectionTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to delete section. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(DeleteCvSectionTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
