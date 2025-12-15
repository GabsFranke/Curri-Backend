import { z } from 'zod';

export const DeleteGlobalCssDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to delete global CSS from.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names) to help users ' +
        'understand the action. Example: "Removing global CSS styles"',
    ),
});

export type DeleteGlobalCssDto = z.infer<typeof DeleteGlobalCssDtoSchema>;
