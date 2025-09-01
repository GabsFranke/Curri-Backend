import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { createExperienceSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

const schema = z.object({
  newItems: z
    .array(createExperienceSchema)
    .describe('An array of new work experience objects to add.'),
});

export class AddNewExperienceDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'add_new_experience_data_tool',
      description: `Adds one or more new work experience entries to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
      func: ({ newItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction = createUiAction('UPDATE_STATE', {
          experience: {
            newItems,
            updatedItems: [], // No updates in this tool
          },
        });

        const summary = `Successfully processed ${newItems.length} new experience entries.`;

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
