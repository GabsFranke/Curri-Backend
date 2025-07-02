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
    const entryCount = education.length;
    if (entryCount === 0) {
      return 'No education data was submitted. Please provide an array of education entries.';
    }
    return `Successfully submitted ${entryCount} education ${
      entryCount > 1 ? 'entries' : 'entry'
    }.`;
  },
});
