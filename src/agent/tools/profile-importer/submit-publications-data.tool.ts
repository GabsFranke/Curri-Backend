import { z } from 'zod';
import { DynamicStructuredTool } from 'langchain/tools';
import { publicationSchema } from '../../schemas/user-profile-for-import.schema';

export const SubmitPublicationsDataTool = new DynamicStructuredTool({
  name: 'SubmitPublicationsDataTool',
  description: `Submits one or more new or updated publication entries extracted from the user's resume. Use this tool to add or modify publications. Each entry must be a complete object.`,
  schema: z.object({
    publications: z
      .array(publicationSchema)
      .describe(
        'An array of publication objects. Can be new entries or existing ones with an ID for updates.',
      ),
  }),
  func: async ({ publications }) => {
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

    return JSON.stringify({
      summary,
      uiAction,
    });
  },
});
