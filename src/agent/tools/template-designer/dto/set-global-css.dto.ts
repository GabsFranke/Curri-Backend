import { z } from 'zod';

export const SetGlobalCssDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to set the global CSS for.'),
  css: z
    .string()
    .describe(
      'The global CSS that applies to the overall template layout. Must use CSS variables for all themeable values (colors, fonts, spacing). Hardcoded values will be rejected during validation.',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names) to help users ' +
        'understand the action. Example: "Setting global CSS styles for your template"',
    ),
});

export type SetGlobalCssDto = z.infer<typeof SetGlobalCssDtoSchema>;
