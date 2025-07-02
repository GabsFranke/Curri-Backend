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
    const entryCount = skills.length;
    if (entryCount === 0) {
      return 'No skill data was submitted. Please provide an array of skill entries.';
    }
    return `Successfully submitted ${entryCount} skill ${
      entryCount > 1 ? 'entries' : 'entry'
    }.`;
  },
});
