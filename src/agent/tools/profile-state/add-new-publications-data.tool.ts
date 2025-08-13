import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { createPublicationSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

const schema = z.object({
  newItems: z
    .array(createPublicationSchema)
    .describe('An array of new publication objects to add.'),
});

export class AddNewPublicationsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'AddNewPublicationsDataTool',
      description: `Adds one or more new publications to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
      func: ({ newItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_STATE',
          payload: {
            publications: {
              newItems,
              updatedItems: [], // No updates in this tool
            },
          },
        };

        const summary = `Successfully processed ${newItems.length} new publication entries.`;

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
