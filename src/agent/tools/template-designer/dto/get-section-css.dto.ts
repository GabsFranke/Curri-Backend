import { z } from 'zod';

export const GetSectionCssDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to retrieve section CSS from.'),
  section_name: z
    .string()
    .describe(
      'The name of the section (e.g., "experience", "skills", "header").',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names, section names) to help users ' +
        'understand the action. Example: "Retrieving CSS for experience section"',
    ),
});

export type GetSectionCssDto = z.infer<typeof GetSectionCssDtoSchema>;
