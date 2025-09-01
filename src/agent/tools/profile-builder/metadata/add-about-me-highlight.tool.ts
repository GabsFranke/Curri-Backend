import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { addAboutMeHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class AddAboutMeHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'add_about_me_highlight_tool',
      description: 'Add a single highlight bullet point to the AboutMe section',
      schema: addAboutMeHighlightSchema,
      func: ({
        highlight,
      }: z.infer<typeof addAboutMeHighlightSchema>): Promise<string> => {
        const uiAction: UiActionDto = createUiAction('UPDATE_PROFILE_ITEM', {
          aboutMe: {
            operation: 'ADD_HIGHLIGHT',
            highlight,
          },
        });

        const summary = `Successfully added highlight to AboutMe section: "${highlight}"`;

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
