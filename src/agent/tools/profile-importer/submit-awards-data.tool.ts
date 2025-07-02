import { z } from 'zod';
import { DynamicStructuredTool } from 'langchain/tools';
import { awardSchema } from '../../schemas/user-profile-for-import.schema';

export const SubmitAwardsDataTool = new DynamicStructuredTool({
  name: 'SubmitAwardsDataTool',
  description: `Submits one or more new or updated award entries extracted from the user's resume. Use this tool to add or modify awards. Each entry must be a complete object.`,
  schema: z.object({
    awards: z
      .array(awardSchema)
      .describe(
        'An array of award objects. Can be new entries or existing ones with an ID for updates.',
      ),
  }),
  func: async ({ awards }) => {
    const entryCount = awards.length;
    if (entryCount === 0) {
      return 'No award data was submitted. Please provide an array of award entries.';
    }
    return `Successfully submitted ${entryCount} award ${
      entryCount > 1 ? 'entries' : 'entry'
    }.`;
  },
});
