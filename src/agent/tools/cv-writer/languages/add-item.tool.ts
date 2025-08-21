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
import { v4 as uuidv4 } from 'uuid';
import { LoggerService } from 'src/logger/logger.service';

const AddLanguageItemToolSchema = z.object({
  cvId: z.string().describe('The ID of the CV to update.'),
  language_item: LanguageItemSchema.omit({ id: true }).describe(
    'The new language item to add.',
  ),
});

type AddLanguageItemToolType = z.infer<typeof AddLanguageItemToolSchema>;

export class AddLanguageItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'add_language_item',
      description: 'Use this tool to add a language item to a CV.',
      schema: AddLanguageItemToolSchema,
      func: async (args: AddLanguageItemToolType) => {
        this.logger.log(
          `AddLanguageItemTool called with args: ${JSON.stringify(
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
          const newLanguageItem = {
            ...args.language_item,
            id: uuidv4(),
          };

          const updatedLanguages = [
            ...(cvContent.languages || []),
            newLanguageItem,
          ];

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
            `Successfully added language item to CV with ID: ${updatedCv.id}`,
          );

          const uiAction: UiActionDto = createUiAction('UPDATE_CV_SECTION', {
            section: 'languages',
            content: updatedCv.preview_content.languages,
          });

          return JSON.stringify({
            uiAction,
            summary: `Successfully added the new language item.`,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in AddLanguageItemTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to add language item. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(AddLanguageItemTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
