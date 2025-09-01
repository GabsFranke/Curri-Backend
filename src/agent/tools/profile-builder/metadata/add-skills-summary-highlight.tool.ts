import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { addSkillsSummaryHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class AddSkillsSummaryHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'add_skills_summary_highlight_tool',
      description:
        'Add a single highlight bullet point to the SkillsSummary section',
      schema: addSkillsSummaryHighlightSchema,
      func: ({
        highlight,
      }: z.infer<typeof addSkillsSummaryHighlightSchema>): Promise<string> => {
        const uiAction: UiActionDto = createUiAction('UPDATE_PROFILE_ITEM', {
          skillsSummary: {
            operation: 'ADD_HIGHLIGHT',
            highlight,
          },
        });

        const summary = `Successfully added highlight to SkillsSummary section: "${highlight}"`;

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
