import { z } from 'zod';
import { DynamicStructuredTool } from 'langchain/tools';
import { projectSchema } from '../../schemas/user-profile-for-import.schema';

export const SubmitProjectsDataTool = new DynamicStructuredTool({
  name: 'SubmitProjectsDataTool',
  description: `Submits one or more new or updated project entries extracted from the user's resume. Use this tool to add or modify projects. Each entry must be a complete object.`,
  schema: z.object({
    projects: z
      .array(projectSchema)
      .describe(
        'An array of project objects. Can be new entries or existing ones with an ID for updates.',
      ),
  }),
  func: async ({ projects }) => {
    const entryCount = projects.length;
    if (entryCount === 0) {
      return 'No project data was submitted. Please provide an array of project entries.';
    }
    return `Successfully submitted ${entryCount} project ${
      entryCount > 1 ? 'entries' : 'entry'
    }.`;
  },
});
