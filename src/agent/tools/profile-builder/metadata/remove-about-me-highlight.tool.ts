import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeAboutMeHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

export class RemoveAboutMeHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'RemoveAboutMeHighlightTool',
      description:
        'Remove a specific highlight bullet point from the AboutMe section by index',
      schema: removeAboutMeHighlightSchema,
      func: ({
        highlightIndex,
      }: z.infer<typeof removeAboutMeHighlightSchema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload: {
            aboutMe: {
              operation: 'REMOVE_HIGHLIGHT',
              highlightIndex,
            },
          },
        };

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
