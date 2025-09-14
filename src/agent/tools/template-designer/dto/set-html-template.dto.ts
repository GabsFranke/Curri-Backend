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
});

export type SetHtmlTemplateDto = z.infer<typeof SetHtmlTemplateDtoSchema>;
