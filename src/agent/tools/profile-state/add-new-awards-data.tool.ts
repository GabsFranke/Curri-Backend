import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { createAwardSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

const schema = z.object({
  newItems: z
    .array(createAwardSchema)
    .describe('An array of new award objects to add.'),
});

export class AddNewAwardsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'AddNewAwardsDataTool',
      description: `Adds one or more new awards to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
      func: ({ newItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_STATE',
          payload: {
            awards: {
              newItems,
              updatedItems: [], // No updates in this tool
            },
          },
        };

        const summary = `Successfully processed ${newItems.length} new award entries.`;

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
