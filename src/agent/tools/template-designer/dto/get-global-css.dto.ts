import { z } from 'zod';

export const GetGlobalCssDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to retrieve the global CSS from.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names) to help users ' +
        'understand the action. Example: "Retrieving global CSS styles"',
    ),
});

export type GetGlobalCssDto = z.infer<typeof GetGlobalCssDtoSchema>;
