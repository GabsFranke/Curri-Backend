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
    const entryCount = publications.length;
    if (entryCount === 0) {
      return 'No publication data was submitted. Please provide an array of publication entries.';
    }
    return `Successfully submitted ${entryCount} publication ${
      entryCount > 1 ? 'entries' : 'entry'
    }.`;
  },
});
