import { z } from 'zod';

export const GetStyleVariablesDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to retrieve style variables from.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names) to help users ' +
        'understand the action. Example: "Retrieving theme variables"',
    ),
});

export type GetStyleVariablesDto = z.infer<typeof GetStyleVariablesDtoSchema>;
