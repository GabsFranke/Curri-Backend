import { z } from 'zod';

export const GenerateTemplatePreviewDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to generate a preview for.'),
});

export type GenerateTemplatePreviewDto = z.infer<
  typeof GenerateTemplatePreviewDtoSchema
>;
