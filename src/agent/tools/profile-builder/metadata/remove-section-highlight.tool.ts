import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeSectionHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

export class RemoveSectionHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'RemoveSectionHighlightTool',
      description:
        'Remove a specific highlight bullet point from an item in any multi-item profile section by index',
      schema: removeSectionHighlightSchema,
      func: ({
        sectionType,
        itemId,
        highlightIndex,
      }: z.infer<typeof removeSectionHighlightSchema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload: {
            [sectionType]: {
              operation: 'REMOVE_HIGHLIGHT',
              itemId,
              highlightIndex,
            },
          },
        };

        const summary = `Successfully removed highlight at index ${highlightIndex} from ${sectionType} item ${itemId}`;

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
