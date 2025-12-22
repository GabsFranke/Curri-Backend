import { z } from 'zod';

export const ListSectionCssDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to list section CSS from.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names) to help users ' +
        'understand the action. Example: "Listing sections with custom CSS"',
    ),
});

export type ListSectionCssDto = z.infer<typeof ListSectionCssDtoSchema>;
