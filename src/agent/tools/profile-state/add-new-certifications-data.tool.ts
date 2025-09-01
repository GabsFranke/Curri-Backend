import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { createCertificationSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

const schema = z.object({
  newItems: z
    .array(createCertificationSchema)
    .describe('An array of new certification objects to add.'),
});

export class AddNewCertificationsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'add_new_certifications_data_tool',
      description: `Adds one or more new certifications to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
      func: ({ newItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction = createUiAction('UPDATE_STATE', {
          certifications: {
            newItems,
            updatedItems: [], // No updates in this tool
          },
        });

        const summary = `Successfully processed ${newItems.length} new certification entries.`;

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
