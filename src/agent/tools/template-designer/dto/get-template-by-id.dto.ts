import { z } from 'zod';

export const GetTemplateByIdDtoSchema = z.object({
  template_id: z.string().describe('The ID of the template to retrieve.'),
});

export type GetTemplateByIdDto = z.infer<typeof GetTemplateByIdDtoSchema>;
