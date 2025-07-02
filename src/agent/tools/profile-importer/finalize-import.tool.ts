import { z } from 'zod';
import { DynamicStructuredTool } from 'langchain/tools';

export const FinalizeImportTool = new DynamicStructuredTool({
  name: 'FinalizeImportTool',
  description:
    'Call this tool ONLY when all data has been successfully extracted and submitted using the other tools. This tool signals that the import process is complete and your job is done.',
  schema: z.object({
    summary: z
      .string()
      .min(1)
      .describe(
        'REQUIRED: A brief, friendly, natural language summary of all the data that was imported.',
      ),
  }),
  func: async ({ summary }) => {
    return `Import complete. Summary: ${summary}`;
  },
});
