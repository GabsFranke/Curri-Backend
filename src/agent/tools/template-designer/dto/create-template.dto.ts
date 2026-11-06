import { z } from 'zod';

export const CreateTemplateDtoSchema = z.object({
  name: z.string().describe('The name of the new template.'),
  description: z.string().describe('A brief description of the template.'),
  style_names: z
    .array(z.string())
    .optional()
    .describe(
      'An optional array of style names to assign to the new template.',
    ),
  template_id: z
    .string()
    .uuid('Invalid template ID format.')
    .optional()
    .describe(
      "Only to rename one of the user's own templates: its ID. Leave it out to create a new template.",
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names) to help users ' +
        'understand the action. Example: "Creating template for Software Engineer CV"',
    ),
});

export type CreateTemplateDto = z.infer<typeof CreateTemplateDtoSchema>;
