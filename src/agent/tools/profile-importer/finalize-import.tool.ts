import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';

export class FinalizeImportTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'finalize_import_tool',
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
      func: ({ summary }: { summary: string }): Promise<string> => {
        // The uiActions are now sent by the individual data submission tools.
        // This tool's only job is to provide the final summary to the user.
        return Promise.resolve(summary);
      },
    });
  }
}
