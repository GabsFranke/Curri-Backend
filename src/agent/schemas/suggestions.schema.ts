import { z } from 'zod';
import {
  aboutMeSchema,
  awardSchema,
  certificationSchema,
  educationSchema,
  experienceSchema,
  projectSchema,
  publicationSchema,
  skillSchema,
  skillsSummarySchema,
  volunteerExperienceSchema,
} from './user-profile-for-import.schema';

// We are using .nullable() on each of the nested objects because the agent
// may not find any suggestions for a particular section.
export const suggestionsSchema = z.object({
  aboutMe: aboutMeSchema.optional().nullable(),
  experience: z.array(experienceSchema).optional().nullable(),
  education: z.array(educationSchema).optional().nullable(),
  skills: z.array(skillSchema).optional().nullable(),
  skillsSummary: skillsSummarySchema.optional().nullable(),
  certifications: z.array(certificationSchema).optional().nullable(),
  projects: z.array(projectSchema).optional().nullable(),
  publications: z.array(publicationSchema).optional().nullable(),
  awards: z.array(awardSchema).optional().nullable(),
  volunteerExperience: z.array(volunteerExperienceSchema).optional().nullable(),
});

export const agentOutputSchema = z.object({
  summary: z
    .string()
    .describe(
      'A brief, friendly, natural language summary of the changes you are suggesting.',
    ),
  newItems: suggestionsSchema.describe(
    'An object containing arrays of new items for each profile section.',
  ),
  updatedItems: suggestionsSchema.describe(
    'An object containing arrays of updated items for each profile section. Remember to include the ID for each updated item.',
  ),
});
