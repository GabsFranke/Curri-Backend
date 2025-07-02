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
    // In a real-world scenario, this is where you might interact with a database.
    // For this agent, the data is collected by the service from the intermediate steps,
    // so we just need to return a confirmation message to the agent.
    const entryCount = experience.length;
    if (entryCount === 0) {
      return 'No experience data was submitted. Please provide an array of experience entries.';
    }
    return `Successfully submitted ${entryCount} work experience ${
      entryCount > 1 ? 'entries' : 'entry'
    }.`;
  },
});
