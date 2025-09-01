import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateSkillSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

const schema = z.object({
  updatedItems: z
    .array(updateSkillSchema)
    .describe(
      'An array of existing skill objects to update. Each item MUST have an ID.',
    ),
});

export class UpdateSkillsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'update_skills_data_tool',
      description: `Updates one or more existing skills in the user's profile. Use this tool for entries that already have an ID.`,
      schema,
      func: ({ updatedItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = createUiAction('UPDATE_STATE', {
          skills: {
            newItems: [], // No new items in this tool
            updatedItems,
          },
        });

        const summary = `Successfully processed ${updatedItems.length} updated skill entries.`;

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
