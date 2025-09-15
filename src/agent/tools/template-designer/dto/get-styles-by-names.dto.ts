import { z } from 'zod';

export const GetStylesByNamesDtoSchema = z.object({
  style_names: z
    .array(z.string())
    .min(1, 'At least one style name must be provided.'),
});

export type GetStylesByNamesDto = z.infer<typeof GetStylesByNamesDtoSchema>;
