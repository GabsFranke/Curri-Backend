import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import {
  CvPreviewContentSchema,
  LanguageItemSchema,
} from 'src/agent/schemas/cv-preview-content.schema';
import { LoggerService } from 'src/logger/logger.service';

const UpdateLanguageItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  language_item: LanguageItemSchema.describe(
    'The updated language item. The `id` field is required.',
  ),
});

type UpdateLanguageItemToolType = z.infer<typeof UpdateLanguageItemToolSchema>;

export class UpdateLanguageItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'update_language_item',
      description: 'Use this tool to update a language item in a CV.',
      schema: UpdateLanguageItemToolSchema,
      func: async (args: UpdateLanguageItemToolType) => {
        this.logger.log(
          `UpdateLanguageItemTool called with args: ${JSON.stringify(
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

          const updatedLanguages = (cvContent.languages || []).map((item) =>
            item.id === args.language_item.id ? args.language_item : item,
          );

          const result = await this.cvService.updateCvSection(
            this.auth0UserId,
            args.cvId,
            { languages: updatedLanguages },
          );

          if (!result.success) {
            throw result.error;
          }

          const updatedCv = result.data;
          this.logger.log(
            `Successfully updated language item in CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'languages',
            content: updatedCv.preview_content.languages,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully updated the language item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in UpdateLanguageItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to update language item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(UpdateLanguageItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
