import { z } from 'zod';

// Define Zod schemas for each section, mirroring the DTO structure

export const aboutMeSchema = z.object({
  description: z
    .string()
    .optional()
    .describe("A summary of the person's professional background."),
  highlights: z
    .array(z.string())
    .optional()
    .nullable()
    .describe('A list of key skills or achievements.'),
});

export const experienceSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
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
  highlights: z.array(z.string()).optional().nullable(),
});

export const educationSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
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
  highlights: z.array(z.string()).optional().nullable(),
});

export const skillSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  skill_name: z.string().optional(),
  category: z.string().optional(),
  proficiency: z.string().optional(),
});

export const skillsSummarySchema = z.object({
  description: z.string().optional(),
  highlights: z.array(z.string()).optional().nullable(),
});

export const certificationSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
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

export const projectSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  project_name: z.string().optional(),
  role: z.string().optional(),
  project_url: z.string().optional(),
  description: z.string().optional(),
  highlights: z.array(z.string()).optional().nullable(),
});

export const publicationSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  title: z.string().optional(),
  publisher: z.string().optional(),
  publication_date: z
    .string()
    .optional()
    .describe('The publication date, in YYYY-MM-DD format.'),
  url: z.string().optional(),
  description: z.string().optional(),
  highlights: z.array(z.string()).optional().nullable(),
});

export const awardSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  title: z.string().optional(),
  awarder: z.string().optional(),
  date: z
    .string()
    .optional()
    .describe('The date of the award, in YYYY-MM-DD format.'),
  description: z.string().optional(),
  highlights: z.array(z.string()).optional().nullable(),
});

export const volunteerExperienceSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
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
  highlights: z.array(z.string()).optional().nullable(),
});
