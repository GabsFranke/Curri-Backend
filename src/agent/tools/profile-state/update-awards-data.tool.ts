import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateAwardSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

const schema = z.object({
  updatedItems: z
    .array(updateAwardSchema)
    .describe(
      'An array of existing award objects to update. Each item MUST have an ID.',
    ),
});

export class UpdateAwardsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'update_awards_data_tool',
      description: `Updates one or more existing awards in the user's profile. Use this tool for entries that already have an ID.`,
      schema,
      func: ({ updatedItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = createUiAction('UPDATE_STATE', {
          awards: {
            newItems: [], // No new items in this tool
            updatedItems,
          },
        });

        const summary = `Successfully processed ${updatedItems.length} updated award entries.`;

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
