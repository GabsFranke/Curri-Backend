import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { addSectionHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class AddSectionHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'add_section_highlight_tool',
      description:
        'Add a highlight bullet point to a specific item in any multi-item profile section (experience, education, projects, certifications, awards, publications, volunteer). ' +
        'Provide a user_facing_msg parameter to display a clear message to the user.',
      schema: addSectionHighlightSchema,
      func: ({
        sectionType,
        itemId,
        highlight,
        user_facing_msg,
      }: z.infer<typeof addSectionHighlightSchema>): Promise<string> => {
        const uiAction: UiActionDto = createUiAction('UPDATE_PROFILE_ITEM', {
          [sectionType]: {
            operation: 'ADD_HIGHLIGHT',
            itemId,
            highlight,
          },
        });

        const summary = `Successfully added highlight to ${sectionType} item ${itemId}: "${highlight}"`;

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
