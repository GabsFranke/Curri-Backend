import { z } from 'zod';

export const GetTopStylesDtoSchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .describe(
      'Number of top styles to retrieve (max 100). Common values: 10, 15, 25. ' +
        'Styles are sorted by sort_order ascending, with most recommended styles first.',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Retrieving top 10 recommended template styles"',
    ),
});

export type GetTopStylesDto = z.infer<typeof GetTopStylesDtoSchema>;
