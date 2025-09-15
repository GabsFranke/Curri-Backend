import { z } from 'zod';

export const SetTemplateStylesDtoSchema = z.object({
  template_id: z.string().uuid('Invalid template ID format.'),
  style_names: z.array(z.string()).optional(),
});

export type SetTemplateStylesDto = z.infer<typeof SetTemplateStylesDtoSchema>;
