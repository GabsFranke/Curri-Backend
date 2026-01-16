import { z } from 'zod';

export const SetTemplateStylesDtoSchema = z.object({
  template_id: z.string().uuid('Invalid template ID format.'),
  style_names: z.array(z.string()).optional(),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names, style names) to help users ' +
        'understand the action. Example: "Applying professional styles to your template"',
    ),
});

export type SetTemplateStylesDto = z.infer<typeof SetTemplateStylesDtoSchema>;
