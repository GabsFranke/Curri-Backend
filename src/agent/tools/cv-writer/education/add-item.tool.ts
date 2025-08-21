import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  EducationItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { v4 as uuidv4 } from 'uuid';
import { LoggerService } from 'src/logger/logger.service';

const AddEducationItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  education_item: EducationItemSchema.omit({ id: true }).describe(
    'The new education item to add.',
  ),
});

type AddEducationItemToolType = z.infer<typeof AddEducationItemToolSchema>;

export class AddEducationItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'add_education_item',
      description: 'Use this tool to add an education item to a CV.',
      schema: AddEducationItemToolSchema,
      func: async (args: AddEducationItemToolType) => {
        this.logger.log(
          `AddEducationItemTool called with args: ${JSON.stringify(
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
          const newEducationItem = {
            ...args.education_item,
            id: uuidv4(),
          };

          const updatedEducation = [
            ...(cvContent.education || []),
            newEducationItem,
          ];

          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { education: updatedEducation },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully added education item to CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'education',
            content: updatedCv.preview_content.education,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully added the new education item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in AddEducationItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to add education item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(AddEducationItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
