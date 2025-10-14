import { z } from 'zod';

export const CreateTemplateDtoSchema = z.object({
  name: z.string().describe('The name of the new template.'),
  description: z.string().describe('A brief description of the template.'),
  style_names: z
    .array(z.string())
    .optional()
    .describe(
      'An optional array of style names to assign to the new template.',
    ),
});

export type CreateTemplateDto = z.infer<typeof CreateTemplateDtoSchema>;
