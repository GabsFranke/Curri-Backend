import { z } from 'zod';

// Define Zod schemas for each section, mirroring the DTO structure

export const aboutMeSchema = z.object({
  description: z
    .string()
    .optional()
    .nullable()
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
  job_title: z.string(),
  company_name: z.string(),
  location: z.string().optional().nullable(),
  start_date: z
    .string()
    .optional()
    .nullable()
    .describe('The start date of the employment, in YYYY-MM-DD format.'),
  end_date: z
    .string()
    .optional()
    .nullable()
    .describe(
      'The end date of the employment, in YYYY-MM-DD format. Null if current.',
    ),
  description: z.string().optional().nullable(),
  highlights: z.array(z.string()).optional().nullable(),
});

export const educationSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  institution_name: z.string(),
  degree_name: z.string().optional().nullable(),
  field_of_study: z.string().optional().nullable(),
  start_date: z
    .string()
    .optional()
    .nullable()
    .describe('The start date of the education, in YYYY-MM-DD format.'),
  end_date: z
    .string()
    .optional()
    .nullable()
    .describe('The end date of the education, in YYYY-MM-DD format.'),
  description: z.string().optional().nullable(),
  highlights: z.array(z.string()).optional().nullable(),
});

export const skillSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  skill_name: z.string(),
  category: z.string().optional().nullable(),
  proficiency: z.string().optional().nullable(),
});

export const skillsSummarySchema = z.object({
  description: z.string().optional().nullable(),
  highlights: z.array(z.string()).optional().nullable(),
});

export const certificationSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  name: z.string(),
  issuing_organization: z.string(),
  issue_date: z
    .string()
    .optional()
    .nullable()
    .describe('The issue date of the certification, in YYYY-MM-DD format.'),
  expiration_date: z
    .string()
    .optional()
    .nullable()
    .describe(
      'The expiration date of the certification, in YYYY-MM-DD format.',
    ),
  credential_id: z.string().optional().nullable(),
  credential_url: z.string().optional().nullable(),
});

export const projectSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  project_name: z.string(),
  role: z.string().optional().nullable(),
  project_url: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  highlights: z.array(z.string()).optional().nullable(),
});

export const publicationSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  title: z.string(),
  publisher: z.string().optional().nullable(),
  publication_date: z
    .string()
    .optional()
    .nullable()
    .describe('The publication date, in YYYY-MM-DD format.'),
  url: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  highlights: z.array(z.string()).optional().nullable(),
});

export const awardSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  title: z.string(),
  awarder: z.string().optional().nullable(),
  date: z
    .string()
    .optional()
    .nullable()
    .describe('The date of the award, in YYYY-MM-DD format.'),
  description: z.string().optional().nullable(),
  highlights: z.array(z.string()).optional().nullable(),
});

export const volunteerExperienceSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  organization: z.string(),
  role: z.string(),
  cause: z.string().optional().nullable(),
  start_date: z
    .string()
    .optional()
    .nullable()
    .describe('The start date of the volunteer work, in YYYY-MM-DD format.'),
  end_date: z
    .string()
    .optional()
    .nullable()
    .describe('The end date of the volunteer work, in YYYY-MM-DD format.'),
  description: z.string().optional().nullable(),
  highlights: z.array(z.string()).optional().nullable(),
});
