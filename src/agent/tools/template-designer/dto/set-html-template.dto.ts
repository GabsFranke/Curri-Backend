import { z } from 'zod';

export const SetHtmlTemplateDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to set the HTML template for.'),
  html_template: z
    .string()
    .describe(
      'The Handlebars-enabled HTML structure for the template. Must include required sections using {{#render_section "section_name"}} helpers and data attributes like data-editable, data-field, and data-section.',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names) to help users ' +
        'understand the action. Example: "Setting HTML structure for your template"',
    ),
});

export type SetHtmlTemplateDto = z.infer<typeof SetHtmlTemplateDtoSchema>;
