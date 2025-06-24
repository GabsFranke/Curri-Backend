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

// Define the suggestions schema to match all profile sections from Prisma
export const suggestionsSchema = z.object({
  aboutMe: aboutMeSchema
    .optional()
    .nullable()
    .describe('About Me section updates (personal info, summary, links)'),
  experience: z
    .array(experienceSchema)
    .optional()
    .nullable()
    .describe('Work experience entries'),
  education: z
    .array(educationSchema)
    .optional()
    .nullable()
    .describe('Education entries'),
  skills: z
    .array(skillSchema)
    .optional()
    .nullable()
    .describe('Individual skill entries'),
  skillsSummary: skillsSummarySchema
    .optional()
    .nullable()
    .describe('Skills summary section'),
  certifications: z
    .array(certificationSchema)
    .optional()
    .nullable()
    .describe('Certification entries'),
  projects: z
    .array(projectSchema)
    .optional()
    .nullable()
    .describe('Project entries'),
  publications: z
    .array(publicationSchema)
    .optional()
    .nullable()
    .describe('Publication entries'),
  awards: z.array(awardSchema).optional().nullable().describe('Award entries'),
  volunteerExperience: z
    .array(volunteerExperienceSchema)
    .optional()
    .nullable()
    .describe('Volunteer experience entries'),
});

export const agentOutputSchema = z.object({
  summary: z
    .string()
    .min(1)
    .describe(
      'REQUIRED: A brief, friendly, natural language summary of the changes you are suggesting. Must not be empty.',
    ),
  newItems: suggestionsSchema.describe(
    'An object containing arrays of completely new items for each profile section. Only include sections where you found new information.',
  ),
  updatedItems: suggestionsSchema.describe(
    'An object containing arrays of updated items for each profile section. Each updated item MUST include the existing ID field for identification.',
  ),
});

// Export the inferred types for use in DTOs
export type SuggestionsType = z.infer<typeof suggestionsSchema>;
export type AgentOutputType = z.infer<typeof agentOutputSchema>;
