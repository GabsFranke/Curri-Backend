import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeAboutMeHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class RemoveAboutMeHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'remove_about_me_highlight_tool',
      description:
        'Remove a specific highlight bullet point from the AboutMe section by index',
      schema: removeAboutMeHighlightSchema,
      func: ({
        highlightIndex,
      }: z.infer<typeof removeAboutMeHighlightSchema>): Promise<string> => {
        const uiAction = createUiAction('UPDATE_PROFILE_ITEM', {
          aboutMe: {
            operation: 'REMOVE_HIGHLIGHT',
            highlightIndex,
          },
        });

        const summary = `Successfully removed highlight at index ${highlightIndex} from AboutMe section`;

        return Promise.resolve(
          JSON.stringify({
            summary,
            uiAction,
          }),
        );
      },
    });
  }
}
