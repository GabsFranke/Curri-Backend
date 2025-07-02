import { z } from 'zod';
import { DynamicStructuredTool } from 'langchain/tools';
import { certificationSchema } from '../../schemas/user-profile-for-import.schema';

export const SubmitCertificationsDataTool = new DynamicStructuredTool({
  name: 'SubmitCertificationsDataTool',
  description: `Submits one or more new or updated certification entries extracted from the user's resume. Use this tool to add or modify certifications. Each entry must be a complete object.`,
  schema: z.object({
    certifications: z
      .array(certificationSchema)
      .describe(
        'An array of certification objects. Can be new entries or existing ones with an ID for updates.',
      ),
  }),
  func: async ({ certifications }) => {
    const entryCount = certifications.length;
    if (entryCount === 0) {
      return 'No certification data was submitted. Please provide an array of certification entries.';
    }
    return `Successfully submitted ${entryCount} certification ${
      entryCount > 1 ? 'entries' : 'entry'
    }.`;
  },
});
