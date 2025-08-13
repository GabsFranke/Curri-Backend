import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { createEducationSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

const schema = z.object({
  newItems: z
    .array(createEducationSchema)
    .describe('An array of new education objects to add.'),
});

export class AddNewEducationDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'AddNewEducationDataTool',
      description: `Adds one or more new education entries to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
      func: ({ newItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_STATE',
          payload: {
            education: {
              newItems,
              updatedItems: [], // No updates in this tool
            },
          },
        };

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
