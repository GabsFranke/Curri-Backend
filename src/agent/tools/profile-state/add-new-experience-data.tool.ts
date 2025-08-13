import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { createExperienceSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

const schema = z.object({
  newItems: z
    .array(createExperienceSchema)
    .describe('An array of new work experience objects to add.'),
});

export class AddNewExperienceDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'AddNewExperienceDataTool',
      description: `Adds one or more new work experience entries to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
      func: ({ newItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_STATE',
          payload: {
            experience: {
              newItems,
              updatedItems: [], // No updates in this tool
            },
          },
        };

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
