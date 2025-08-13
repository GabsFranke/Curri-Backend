import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateAboutMeHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

export class UpdateAboutMeHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'UpdateAboutMeHighlightTool',
      description:
        'Update a specific highlight bullet point in the AboutMe section by index',
      schema: updateAboutMeHighlightSchema,
      func: ({
        highlightIndex,
        newHighlight,
      }: z.infer<typeof updateAboutMeHighlightSchema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload: {
            aboutMe: {
              operation: 'UPDATE_HIGHLIGHT',
              highlightIndex,
              newHighlight,
            },
          },
        };

        const summary = `Successfully updated highlight at index ${highlightIndex} in AboutMe section to: "${newHighlight}"`;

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
