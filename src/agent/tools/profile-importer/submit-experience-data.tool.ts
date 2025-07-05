import { z } from 'zod';
import { DynamicStructuredTool } from 'langchain/tools';
import { experienceSchema } from '../../schemas/user-profile-for-import.schema';

export const SubmitExperienceDataTool = new DynamicStructuredTool({
  name: 'SubmitExperienceDataTool',
  description: `Submits one or more new or updated work experience entries extracted from the user's resume. Use this tool to add or modify work history. Each entry must be a complete object.`,
  schema: z.object({
    experience: z
      .array(experienceSchema)
      .describe(
        'An array of work experience objects. Can be new entries or existing ones with an ID for updates.',
      ),
  }),
  func: async ({ experience }) => {
    const newItems = experience.filter((item) => !item.id);
    const updatedItems = experience.filter((item) => !!item.id);

    const uiAction = {
      type: 'UPDATE_STATE',
      payload: {
        experience: {
          newItems,
          updatedItems,
        },
      },
    };

    const summary = `Successfully processed ${experience.length} experience entries.`;

    // Return a stringified JSON object so the streaming service can parse it
    return JSON.stringify({
      summary,
      uiAction,
    });
  },
});
