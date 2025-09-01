import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateSkillsSummaryHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class UpdateSkillsSummaryHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'update_skills_summary_highlight_tool',
      description:
        'Update a specific highlight bullet point in the SkillsSummary section by index',
      schema: updateSkillsSummaryHighlightSchema,
      func: ({
        highlightIndex,
        newHighlight,
      }: z.infer<
        typeof updateSkillsSummaryHighlightSchema
      >): Promise<string> => {
        const uiAction = createUiAction('UPDATE_PROFILE_ITEM', {
          skillsSummary: {
            operation: 'UPDATE_HIGHLIGHT',
            highlightIndex,
            newHighlight,
          },
        });

        const summary = `Successfully updated highlight at index ${highlightIndex} in SkillsSummary section to: "${newHighlight}"`;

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
