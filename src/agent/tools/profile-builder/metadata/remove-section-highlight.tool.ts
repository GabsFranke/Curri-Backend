import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeSectionHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class RemoveSectionHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'remove_section_highlight_tool',
      description:
        'Remove a specific highlight bullet point from an item in any multi-item profile section by index. ' +
        'Provide a user_facing_msg parameter to display a clear message to the user.',
      schema: removeSectionHighlightSchema,
      func: ({
        sectionType,
        itemId,
        highlightIndex,
        user_facing_msg,
      }: z.infer<typeof removeSectionHighlightSchema>): Promise<string> => {
        const uiAction = createUiAction('UPDATE_PROFILE_ITEM', {
          [sectionType]: {
            operation: 'REMOVE_HIGHLIGHT',
            itemId,
            highlightIndex,
          },
        });

        const summary = `Successfully removed highlight at index ${highlightIndex} from ${sectionType} item ${itemId}`;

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
