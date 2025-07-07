import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { createCertificationSchema } from '../../schemas/user-profile-for-import.schema';

const schema = z.object({
  newItems: z
    .array(createCertificationSchema)
    .describe('An array of new certification objects to add.'),
});

export class AddNewCertificationsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'AddNewCertificationsDataTool',
      description: `Adds one or more new certifications to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
      func: ({ newItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction = {
          type: 'UPDATE_STATE',
          payload: {
            certifications: {
              newItems,
              updatedItems: [], // No updates in this tool
            },
          },
        };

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
