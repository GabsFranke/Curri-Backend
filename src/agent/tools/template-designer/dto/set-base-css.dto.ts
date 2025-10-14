import { z } from 'zod';

export const SetBaseCssDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to set the base CSS for.'),
  base_css: z
    .string()
    .describe(
      'The CSS rules that apply the theme. Must use CSS variables (e.g., var(--color-primary)) for all theme-related properties and should not contain hardcoded values like #2d3748 or 16px.',
    ),
});

export type SetBaseCssDto = z.infer<typeof SetBaseCssDtoSchema>;
