import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateSectionHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

export class UpdateSectionHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'UpdateSectionHighlightTool',
      description:
        'Update a specific highlight bullet point in an item from any multi-item profile section by index',
      schema: updateSectionHighlightSchema,
      func: ({
        sectionType,
        itemId,
        highlightIndex,
        newHighlight,
      }: z.infer<typeof updateSectionHighlightSchema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload: {
            [sectionType]: {
              operation: 'UPDATE_HIGHLIGHT',
              itemId,
              highlightIndex,
              newHighlight,
            },
          },
        };

        const summary = `Successfully updated highlight at index ${highlightIndex} in ${sectionType} item ${itemId} to: "${newHighlight}"`;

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
