import { z } from 'zod';

export const SetLayoutDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to set the layout for.'),
  html: z
    .string()
    .describe(
      'The layout HTML structure containing section placeholders. Must include all 11 required section placeholders using the pattern {{#> section "name"}}{{/section}}. The layout defines the overall structure (e.g., two-column grid, header/sidebar/main) without section content.',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names) to help users ' +
        'understand the action. Example: "Setting layout structure for your template"',
    ),
});

export type SetLayoutDto = z.infer<typeof SetLayoutDtoSchema>;
