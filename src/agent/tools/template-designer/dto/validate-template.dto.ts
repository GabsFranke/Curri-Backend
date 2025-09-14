import { z } from 'zod';

export const ValidateTemplateDtoSchema = z.object({
  template_id: z.string().describe('The ID of the template to validate.'),
});

export type ValidateTemplateDto = z.infer<typeof ValidateTemplateDtoSchema>;
