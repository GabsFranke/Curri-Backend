import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { publicationSchema } from '../../schemas/user-profile-for-import.schema';

const schema = z.object({
  publications: z
    .array(publicationSchema)
    .describe(
      'An array of publication objects. Can be new entries or existing ones with an ID for updates.',
    ),
});

export class SubmitPublicationsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'SubmitPublicationsDataTool',
      description: `Submits one or more new or updated publication entries extracted from the user's resume. Use this tool to add or modify publications. Each entry must be a complete object.`,
      schema,
      func: ({ publications }: z.infer<typeof schema>): Promise<string> => {
        const newItems = publications.filter((item) => !item.id);
        const updatedItems = publications.filter((item) => !!item.id);

        const uiAction = {
          type: 'UPDATE_STATE',
          payload: {
            publications: {
              newItems,
              updatedItems,
            },
          },
        };

        const summary = `Successfully processed ${publications.length} publication entries.`;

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
