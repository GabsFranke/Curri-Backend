import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeSkillsSummaryHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class RemoveSkillsSummaryHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'remove_skills_summary_highlight_tool',
      description:
        'Remove a specific highlight bullet point from the SkillsSummary section by index',
      schema: removeSkillsSummaryHighlightSchema,
      func: ({
        highlightIndex,
      }: z.infer<
        typeof removeSkillsSummaryHighlightSchema
      >): Promise<string> => {
        const uiAction = createUiAction('UPDATE_PROFILE_ITEM', {
          skillsSummary: {
            operation: 'REMOVE_HIGHLIGHT',
            highlightIndex,
          },
        });

        const summary = `Successfully removed highlight at index ${highlightIndex} from SkillsSummary section`;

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
