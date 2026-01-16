import { z } from 'zod';

export const SetSectionCssDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to set section CSS for.'),
  section_name: z
    .string()
    .describe(
      'The name of the section (e.g., "experience", "skills", "header").',
    ),
  css: z
    .string()
    .describe(
      'The section CSS string. Must use CSS variables for themeable values (colors, sizes). No hardcoded values allowed.',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names, section names) to help users ' +
        'understand the action. Example: "Setting CSS for experience section"',
    ),
});

export type SetSectionCssDto = z.infer<typeof SetSectionCssDtoSchema>;
