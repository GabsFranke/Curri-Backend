import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateAboutMeHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class UpdateAboutMeHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'update_about_me_highlight_tool',
      description:
        'Update a specific highlight bullet point in the AboutMe section by index. ' +
        'Provide a user_facing_msg parameter to display a clear message to the user.',
      schema: updateAboutMeHighlightSchema,
      func: ({
        highlightIndex,
        newHighlight,
        user_facing_msg,
      }: z.infer<typeof updateAboutMeHighlightSchema>): Promise<string> => {
        const uiAction = createUiAction('UPDATE_PROFILE_ITEM', {
          aboutMe: {
            operation: 'UPDATE_HIGHLIGHT',
            highlightIndex,
            newHighlight,
          },
        });

        const summary = `Successfully updated highlight at index ${highlightIndex} in AboutMe section to: "${newHighlight}"`;

        return Promise.resolve(
          JSON.stringify({
            summary,
            uiAction,
            user_facing_msg,
          }),
        );
      },
    });
  }
}
