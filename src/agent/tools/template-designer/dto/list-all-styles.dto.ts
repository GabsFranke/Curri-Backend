import { z } from 'zod';

export const ListAllStylesDtoSchema = z.object({
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Retrieving available template styles"',
    ),
});

export type ListAllStylesDto = z.infer<typeof ListAllStylesDtoSchema>;
