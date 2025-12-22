import { z } from 'zod';

export const DeleteSectionDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to delete the section from.'),
  section_name: z
    .string()
    .describe(
      'The name of the section to delete (clear its content). Valid sections are: about_me, summary, experience, education, projects, skills, certifications, awards, publications, volunteer_experience, languages.',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names, section names) to help users ' +
        'understand the action. Example: "Clearing experience section content"',
    ),
});

export type DeleteSectionDto = z.infer<typeof DeleteSectionDtoSchema>;
