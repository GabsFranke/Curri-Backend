import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

// Define Zod schemas for each section, mirroring the DTO structure

const aboutMeSchema = z.object({
  description: z
    .string()
    .optional()
    .describe("A summary of the person's professional background."),
  highlights: z
    .array(z.string())
    .optional()
    .describe('A list of key skills or achievements.'),
});

const experienceSchema = z.object({
  job_title: z.string().optional(),
  company_name: z.string().optional(),
  location: z.string().optional(),
  start_date: z
    .string()
    .optional()
    .describe('The start date of the employment, in YYYY-MM-DD format.'),
  end_date: z
    .string()
    .optional()
    .describe(
      'The end date of the employment, in YYYY-MM-DD format. Null if current.',
    ),
  description: z.string().optional(),
  highlights: z.array(z.string()).optional(),
});

const educationSchema = z.object({
  institution_name: z.string().optional(),
  degree_name: z.string().optional(),
  field_of_study: z.string().optional(),
  start_date: z
    .string()
    .optional()
    .describe('The start date of the education, in YYYY-MM-DD format.'),
  end_date: z
    .string()
    .optional()
    .describe('The end date of the education, in YYYY-MM-DD format.'),
  description: z.string().optional(),
  highlights: z.array(z.string()).optional(),
});

const skillSchema = z.object({
  skill_name: z.string().optional(),
  category: z.string().optional(),
  proficiency: z.string().optional(),
});

const skillsSummarySchema = z.object({
  description: z.string().optional(),
  highlights: z.array(z.string()).optional(),
});

const certificationSchema = z.object({
  name: z.string().optional(),
  issuing_organization: z.string().optional(),
  issue_date: z
    .string()
    .optional()
    .describe('The issue date of the certification, in YYYY-MM-DD format.'),
  expiration_date: z
    .string()
    .optional()
    .describe(
      'The expiration date of the certification, in YYYY-MM-DD format.',
    ),
  credential_id: z.string().optional(),
  credential_url: z.string().optional(),
});

const projectSchema = z.object({
  project_name: z.string().optional(),
  role: z.string().optional(),
  project_url: z.string().optional(),
  description: z.string().optional(),
  highlights: z.array(z.string()).optional(),
});

const publicationSchema = z.object({
  title: z.string().optional(),
  publisher: z.string().optional(),
  publication_date: z
    .string()
    .optional()
    .describe('The publication date, in YYYY-MM-DD format.'),
  url: z.string().optional(),
  description: z.string().optional(),
  highlights: z.array(z.string()).optional(),
});

const awardSchema = z.object({
  title: z.string().optional(),
  awarder: z.string().optional(),
  date: z
    .string()
    .optional()
    .describe('The date of the award, in YYYY-MM-DD format.'),
  description: z.string().optional(),
  highlights: z.array(z.string()).optional(),
});

const volunteerExperienceSchema = z.object({
  organization: z.string().optional(),
  role: z.string().optional(),
  cause: z.string().optional(),
  start_date: z
    .string()
    .optional()
    .describe('The start date of the volunteer work, in YYYY-MM-DD format.'),
  end_date: z
    .string()
    .optional()
    .describe('The end date of the volunteer work, in YYYY-MM-DD format.'),
  description: z.string().optional(),
  highlights: z.array(z.string()).optional(),
});

// Main schema for the entire profile
const userProfileForImportSchema = z.object({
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
// Generate and export the JSON schema
export const userProfileForImportJsonSchema = zodToJsonSchema(
  userProfileForImportSchema,
  'userProfileForImportSchema',
);
