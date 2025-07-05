import { z } from 'zod';
import { DynamicStructuredTool } from 'langchain/tools';
import { educationSchema } from '../../schemas/user-profile-for-import.schema';

export const SubmitEducationDataTool = new DynamicStructuredTool({
  name: 'SubmitEducationDataTool',
  description: `Submits one or more new or updated education entries extracted from the user's resume. Use this tool to add or modify education history. Each entry must be a complete object.`,
  schema: z.object({
    education: z
      .array(educationSchema)
      .describe(
        'An array of education objects. Can be new entries or existing ones with an ID for updates.',
      ),
  }),
  func: async ({ education }) => {
    const newItems = education.filter((item) => !item.id);
    const updatedItems = education.filter((item) => !!item.id);

    const uiAction = {
      type: 'UPDATE_STATE',
      payload: {
        education: {
          newItems,
          updatedItems,
        },
      },
    };

    const summary = `Successfully processed ${education.length} education entries.`;

    return JSON.stringify({
      summary,
      uiAction,
    });
  },
});
