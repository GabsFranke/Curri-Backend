import { z } from 'zod';
import { DynamicStructuredTool } from 'langchain/tools';
import { volunteerExperienceSchema } from '../../schemas/user-profile-for-import.schema';

export const SubmitVolunteerExperienceDataTool = new DynamicStructuredTool({
  name: 'SubmitVolunteerExperienceDataTool',
  description: `Submits one or more new or updated volunteer experience entries extracted from the user's resume. Use this tool to add or modify volunteer experiences. Each entry must be a complete object.`,
  schema: z.object({
    volunteerExperience: z
      .array(volunteerExperienceSchema)
      .describe(
        'An array of volunteer experience objects. Can be new entries or existing ones with an ID for updates.',
      ),
  }),
  func: async ({ volunteerExperience }) => {
    const entryCount = volunteerExperience.length;
    if (entryCount === 0) {
      return 'No volunteer experience data was submitted. Please provide an array of volunteer experience entries.';
    }
    return `Successfully submitted ${entryCount} volunteer experience ${
      entryCount > 1 ? 'entries' : 'entry'
    }.`;
  },
});
