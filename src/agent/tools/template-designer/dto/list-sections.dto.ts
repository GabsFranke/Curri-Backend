import { z } from 'zod';

export const ListSectionsDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to list sections for.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names) to help users ' +
        'understand the action. Example: "Checking which sections are filled"',
    ),
});

export type ListSectionsDto = z.infer<typeof ListSectionsDtoSchema>;
