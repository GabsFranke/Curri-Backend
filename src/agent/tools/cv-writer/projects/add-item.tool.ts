import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/common/dto/ui-action.dto';
import {
  CvPreviewContentSchema,
  ProjectItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { v4 as uuidv4 } from 'uuid';
import { LoggerService } from 'src/logger/logger.service';

const AddProjectItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  project_item: ProjectItemSchema.omit({ id: true }).describe(
    'The new project item to add.',
  ),
});

type AddProjectItemToolType = z.infer<typeof AddProjectItemToolSchema>;

export class AddProjectItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'add_project_item',
      description: 'Use this tool to add a project item to a CV.',
      schema: AddProjectItemToolSchema,
      func: async (args: AddProjectItemToolType) => {
        this.logger.log(
          `AddProjectItemTool called with args: ${JSON.stringify(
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
          const newProjectItem = {
            ...args.project_item,
            id: uuidv4(),
          };

          const updatedProjects = [
            ...(cvContent.projects || []),
            newProjectItem,
          ];

          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { projects: updatedProjects },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully added project item to CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = {
            type: 'UPDATE_CV_SECTION',
            payload: {
              section: 'projects',
              content: updatedCv.preview_content.projects,
            },
          };

          return JSON.stringify({
            uiAction,
            summary: `Successfully added the new project item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in AddProjectItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to add project item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(AddProjectItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
