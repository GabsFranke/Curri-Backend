import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { createSkillSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

const schema = z.object({
  newItems: z
    .array(createSkillSchema)
    .describe('An array of new skill objects to add.'),
});

export class AddNewSkillsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'AddNewSkillsDataTool',
      description: `Adds one or more new skills to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
      func: ({ newItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_STATE',
          payload: {
            skills: {
              newItems,
              updatedItems: [], // No updates in this tool
            },
          },
        };

        const summary = `Successfully processed ${newItems.length} new skill entries.`;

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
