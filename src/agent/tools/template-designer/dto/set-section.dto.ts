import { z } from 'zod';

export const SetSectionDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to set the section for.'),
  section_name: z
    .string()
    .describe(
      'The name of the section to set. Valid sections are: about_me, summary, experience, education, projects, skills, certifications, awards, publications, volunteer_experience, languages.',
    ),
  html: z
    .string()
    .describe(
      'The HTML content for the section. The system will automatically apply fixes (add data-deletable-item, insert {{@index}}, wrap orphan expressions) before validation. Array sections (experience, education, projects, certifications, awards, publications, volunteer_experience, languages) should contain {{#each}} loops. Singleton sections (about_me, summary, skills) should contain direct content.',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names, section names) to help users ' +
        'understand the action. Example: "Setting experience section with job history"',
    ),
});

export type SetSectionDto = z.infer<typeof SetSectionDtoSchema>;
