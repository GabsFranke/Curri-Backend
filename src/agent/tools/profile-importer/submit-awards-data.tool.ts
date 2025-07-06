import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { awardSchema } from '../../schemas/user-profile-for-import.schema';

const schema = z.object({
  awards: z
    .array(awardSchema)
    .describe(
      'An array of award objects. Can be new entries or existing ones with an ID for updates.',
    ),
});

export class SubmitAwardsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'SubmitAwardsDataTool',
      description: `Submits one or more new or updated award entries extracted from the user's resume. Use this tool to add or modify awards. Each entry must be a complete object.`,
      schema,
      func: ({ awards }: z.infer<typeof schema>): Promise<string> => {
        const newItems = awards.filter((item) => !item.id);
        const updatedItems = awards.filter((item) => !!item.id);

        const uiAction = {
          type: 'UPDATE_STATE',
          payload: {
            awards: {
              newItems,
              updatedItems,
            },
          },
        };

        const summary = `Successfully processed ${awards.length} award entries.`;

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
