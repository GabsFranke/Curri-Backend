import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeAboutMeHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class RemoveAboutMeHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'remove_about_me_highlight_tool',
      description:
        'Remove a specific highlight bullet point from the AboutMe section by index. ' +
        'Provide a user_facing_msg parameter to display a clear message to the user.',
      schema: removeAboutMeHighlightSchema,
      func: ({
        highlightIndex,
        user_facing_msg,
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
            user_facing_msg,
          }),
        );
      },
    });
  }
}
