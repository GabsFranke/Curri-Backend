import { z } from 'zod';

export const GetStylesByNamesDtoSchema = z.object({
  style_names: z
    .array(z.string())
    .min(1, 'At least one style name must be provided.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., style names) to help users ' +
        'understand the action. Example: "Retrieving professional style options"',
    ),
});

export type GetStylesByNamesDto = z.infer<typeof GetStylesByNamesDtoSchema>;
