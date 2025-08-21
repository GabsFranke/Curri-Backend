import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  ProjectItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { LoggerService } from 'src/logger/logger.service';

const UpdateProjectItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  project_item: ProjectItemSchema.describe(
    'The updated project item. The `id` field is required.',
  ),
});

type UpdateProjectItemToolType = z.infer<typeof UpdateProjectItemToolSchema>;

export class UpdateProjectItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_project_item',
      description: 'Use this tool to update a project item in a CV.',
      schema: UpdateProjectItemToolSchema,
      func: async (args: UpdateProjectItemToolType) => {
        this.logger.log(
          `UpdateProjectItemTool called with args: ${JSON.stringify(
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

          const updatedProjects = (cvContent.projects || []).map((item) =>
            item.id === args.project_item.id ? args.project_item : item,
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
            `Successfully updated project item in CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'projects',
            content: updatedCv.preview_content.projects,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully updated the project item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in UpdateProjectItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update project item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(UpdateProjectItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
