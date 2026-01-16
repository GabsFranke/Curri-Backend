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

// Defines the schema for a complete user profile import.
// This is used to accumulate data from various granular import tools.
export const profileImportSchema = z.object({
  aboutMe: aboutMeSchema
    .optional()
    .nullable()
    .describe('About Me section (personal info, summary, links)'),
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

// Export the inferred type for use in DTOs and services.
export type ProfileImportType = z.infer<typeof profileImportSchema>;
