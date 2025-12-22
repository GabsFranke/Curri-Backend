import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateSectionHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class UpdateSectionHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'update_section_highlight_tool',
      description:
        'Update a specific highlight bullet point in an item from any multi-item profile section by index. ' +
        'Provide a user_facing_msg parameter to display a clear message to the user.',
      schema: updateSectionHighlightSchema,
      func: ({
        sectionType,
        itemId,
        highlightIndex,
        newHighlight,
        user_facing_msg,
      }: z.infer<typeof updateSectionHighlightSchema>): Promise<string> => {
        const uiAction = createUiAction('UPDATE_PROFILE_ITEM', {
          [sectionType]: {
            operation: 'UPDATE_HIGHLIGHT',
            itemId,
            highlightIndex,
            newHighlight,
          },
        });

        const summary = `Successfully updated highlight at index ${highlightIndex} in ${sectionType} item ${itemId} to: "${newHighlight}"`;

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
