import { z } from 'zod';

export const DeleteLayoutDtoSchema = z.object({
  template_id: z
    .string()
    .describe(
      'The ID of the template to delete the layout from (reset to default).',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names) to help users ' +
        'understand the action. Example: "Resetting layout to default structure"',
    ),
});

export type DeleteLayoutDto = z.infer<typeof DeleteLayoutDtoSchema>;
