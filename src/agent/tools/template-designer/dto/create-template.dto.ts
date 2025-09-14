import { z } from 'zod';

export const CreateTemplateDtoSchema = z.object({
  name: z.string().describe('The name of the new template.'),
  description: z.string().describe('A brief description of the template.'),
});

export type CreateTemplateDto = z.infer<typeof CreateTemplateDtoSchema>;
