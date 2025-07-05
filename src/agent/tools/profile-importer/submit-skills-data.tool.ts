import { z } from 'zod';
import { DynamicStructuredTool } from 'langchain/tools';
import { skillSchema } from '../../schemas/user-profile-for-import.schema';

export const SubmitSkillsDataTool = new DynamicStructuredTool({
  name: 'SubmitSkillsDataTool',
  description: `Submits one or more new or updated skill entries extracted from the user's resume. Use this tool to add or modify skills. Each entry must be a complete object.`,
  schema: z.object({
    skills: z
      .array(skillSchema)
      .describe(
        'An array of skill objects. Can be new entries or existing ones with an ID for updates.',
      ),
  }),
  func: async ({ skills }) => {
    const newItems = skills.filter((item) => !item.id);
    const updatedItems = skills.filter((item) => !!item.id);

    const uiAction = {
      type: 'UPDATE_STATE',
      payload: {
        skills: {
          newItems,
          updatedItems,
        },
      },
    };

    const summary = `Successfully processed ${skills.length} skill entries.`;

    return JSON.stringify({
      summary,
      uiAction,
    });
  },
});
