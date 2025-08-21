import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { CvPreviewContentSchema } from 'src/agent/schemas/cv-preview-content.schema';
import { LoggerService } from 'src/logger/logger.service';

const DeleteProjectItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  item_id: z.string().describe('The ID of the project item to delete.'),
});

type DeleteProjectItemToolType = z.infer<typeof DeleteProjectItemToolSchema>;

export class DeleteProjectItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'delete_project_item',
      description: 'Use this tool to delete a project item from a CV.',
      schema: DeleteProjectItemToolSchema,
      func: async (args: DeleteProjectItemToolType) => {
        this.logger.log(
          `DeleteProjectItemTool called with args: ${JSON.stringify(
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

          const originalProjects = cvContent.projects || [];
          const itemToDelete = originalProjects.find(
            (item) => item.id === args.item_id,
          );

          if (!itemToDelete) {
            return JSON.stringify({
              summary: `Error: Projects item with ID ${args.item_id} not found.`,
            });
          }

          const updatedProjects = originalProjects.filter(
            (item) => item.id !== args.item_id,
          );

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
            `Successfully deleted project item from CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'projects',
            content: updatedCv.preview_content.projects,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully deleted the project item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in DeleteProjectItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to delete project item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(DeleteProjectItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
