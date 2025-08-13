import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeSkillsSummaryHighlightSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

export class RemoveSkillsSummaryHighlightTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'RemoveSkillsSummaryHighlightTool',
      description:
        'Remove a specific highlight bullet point from the SkillsSummary section by index',
      schema: removeSkillsSummaryHighlightSchema,
      func: ({
        highlightIndex,
      }: z.infer<
        typeof removeSkillsSummaryHighlightSchema
      >): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload: {
            skillsSummary: {
              operation: 'REMOVE_HIGHLIGHT',
              highlightIndex,
            },
          },
        };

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
