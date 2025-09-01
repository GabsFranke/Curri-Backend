import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { createEducationSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

const schema = z.object({
  newItems: z
    .array(createEducationSchema)
    .describe('An array of new education objects to add.'),
});

export class AddNewEducationDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'add_new_education_data_tool',
      description: `Adds one or more new education entries to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
      func: ({ newItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction = createUiAction('UPDATE_STATE', {
          education: {
            newItems,
            updatedItems: [], // No updates in this tool
          },
        });

        const summary = `Successfully processed ${newItems.length} new education entries.`;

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
