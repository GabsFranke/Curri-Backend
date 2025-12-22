import { z } from 'zod';

export const GetSectionDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to retrieve the section from.'),
  section_name: z
    .string()
    .describe(
      'The name of the section to retrieve. Valid sections are: about_me, summary, experience, education, projects, skills, certifications, awards, publications, volunteer_experience, languages.',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names, section names) to help users ' +
        'understand the action. Example: "Retrieving experience section content"',
    ),
});

export type GetSectionDto = z.infer<typeof GetSectionDtoSchema>;
