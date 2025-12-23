import { z } from 'zod';

// Gemini-compatible metadata schema (array instead of z.record)
// This avoids "Proto field is not repeating" errors with Gemini API
// Values can be any JSON type (string, number, boolean, array, object)
const metadataSchema = z
  .array(
    z.object({
      key: z.string().describe('Metadata key'),
      value: z
        .unknown()
        .describe(
          'Metadata value - can be any JSON value: string, number, boolean, array, or object',
        ),
    }),
  )
  .optional()
  .describe(
    'Extracted facts (skills, technologies, qualities, metrics) as key-value pairs.',
  );

// Define Zod schemas for each section, mirroring the DTO structure and Prisma constraints

export const aboutMeSchema = z.object({
  name: z.string().min(1).describe("REQUIRED: The person's first name."),
  lastName: z.string().min(1).describe("REQUIRED: The person's last name."),
  location: z.string().optional().describe("The person's location/address."),
  email: z.string().optional().describe("The person's email address."),
  phone: z
    .string()
    .optional()
    .describe("The person's phone number as a string."),
  description: z
    .string()
    .optional()
    .describe("A summary of the person's professional background."),
  highlights: z
    .array(z.string())
    .optional()
    .describe('A list of key skills or achievements.'),
  links: z
    .array(
      z.object({
        key: z
          .string()
          .describe("Link type (e.g., 'LinkedIn', 'GitHub', 'Portfolio')"),
        value: z.string().describe('The URL'),
      }),
    )
    .optional()
    .describe('Professional links and social profiles.'),
  metadata: metadataSchema,
});

export const experienceSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  job_title: z
    .string()
    .min(1)
    .describe(
      'REQUIRED: The job title or role. If unclear from resume, infer from context or use descriptive placeholder.',
    ),
  company_name: z
    .string()
    .min(1)
    .describe('REQUIRED: The company name. Must not be empty.'),
  location: z.string().optional().describe('The location of the company.'),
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
  description: z
    .string()
    .optional()
    .describe('A description of the role and responsibilities.'),
  highlights: z
    .array(z.string())
    .optional()
    .describe('Key achievements and responsibilities as bullet points.'),
  metadata: metadataSchema,
  display_order: z
    .number()
    .int()
    .optional()
    .describe('The display order of the experience item.'),
});

export const createExperienceSchema = experienceSchema.omit({ id: true });
export const updateExperienceSchema = experienceSchema.extend({
  id: z.string().describe('REQUIRED: The ID of the existing item to update.'),
});

export const educationSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  institution_name: z
    .string()
    .min(1)
    .describe('REQUIRED: The name of the educational institution.'),
  degree_name: z
    .string()
    .optional()
    .describe('The degree name (e.g., Bachelor of Science, Master of Arts).'),
  field_of_study: z
    .string()
    .optional()
    .describe('The field of study or major.'),
  start_date: z
    .string()
    .optional()
    .describe('The start date of the education, in YYYY-MM-DD format.'),
  end_date: z
    .string()
    .optional()
    .describe('The end date of the education, in YYYY-MM-DD format.'),
  description: z
    .string()
    .optional()
    .describe('Additional details like thesis, activities, honors.'),
  highlights: z
    .array(z.string())
    .optional()
    .describe('Key achievements during education as bullet points.'),
  metadata: metadataSchema,
  display_order: z
    .number()
    .int()
    .optional()
    .describe('The display order of the education item.'),
});

export const createEducationSchema = educationSchema.omit({ id: true });
export const updateEducationSchema = educationSchema.extend({
  id: z.string().describe('REQUIRED: The ID of the existing item to update.'),
});

export const skillSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  skill_name: z.string().min(1).describe('REQUIRED: The name of the skill.'),
  category: z
    .string()
    .optional()
    .describe(
      'The skill category (e.g., Programming Language, Software, Soft Skill).',
    ),
  proficiency: z
    .string()
    .optional()
    .describe(
      'The proficiency level (e.g., Beginner, Intermediate, Advanced, Expert).',
    ),
  display_order: z
    .number()
    .int()
    .optional()
    .describe('The display order of the skill item.'),
});

export const createSkillSchema = skillSchema.omit({ id: true });
export const updateSkillSchema = skillSchema.extend({
  id: z.string().describe('REQUIRED: The ID of the existing item to update.'),
});

export const skillsSummarySchema = z.object({
  description: z
    .string()
    .optional()
    .describe("A narrative summary of the person's skills and expertise."),
  highlights: z
    .array(z.string())
    .optional()
    .describe('Key skills and competencies as bullet points.'),
  metadata: metadataSchema,
});

export const certificationSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  name: z
    .string()
    .min(2)
    .max(255)
    .describe('REQUIRED: Name of the certification (2-255 characters).'),
  issuing_organization: z
    .string()
    .min(2)
    .max(255)
    .describe(
      'REQUIRED: Organization that issued the certification (2-255 characters).',
    ),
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
  credential_id: z
    .string()
    .max(100)
    .optional()
    .describe('Credential ID or number (max 100 characters).'),
  credential_url: z
    .string()
    .max(500)
    .optional()
    .describe('URL to verify the certification (max 500 characters).'),
  display_order: z
    .number()
    .int()
    .optional()
    .describe('The display order of the certification item.'),
});

export const createCertificationSchema = certificationSchema.omit({ id: true });
export const updateCertificationSchema = certificationSchema.extend({
  id: z.string().describe('REQUIRED: The ID of the existing item to update.'),
});

export const projectSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  project_name: z
    .string()
    .min(1)
    .describe('REQUIRED: The name of the project.'),
  role: z.string().optional().describe('Your role in the project.'),
  project_url: z
    .string()
    .optional()
    .describe('URL to the project (if available).'),
  description: z
    .string()
    .optional()
    .describe('Description of the project, your role, and outcomes.'),
  highlights: z
    .array(z.string())
    .optional()
    .describe('Key achievements and technologies used as bullet points.'),
  metadata: z
    .array(
      z.object({
        key: z.string().describe('Metadata key'),
        value: z
          .unknown()
          .describe(
            'Metadata value - can be any JSON value: string, number, boolean, array, or object',
          ),
      }),
    )
    .optional()
    .describe(
      'Extracted facts (technologies, skills, metrics, team size) as key-value pairs.',
    ),
  display_order: z
    .number()
    .int()
    .optional()
    .describe('The display order of the project item.'),
});

export const createProjectSchema = projectSchema.omit({ id: true });
export const updateProjectSchema = projectSchema.extend({
  id: z.string().describe('REQUIRED: The ID of the existing item to update.'),
});

export const publicationSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  title: z.string().min(1).describe('REQUIRED: The title of the publication.'),
  publisher: z.string().optional().describe('The publisher or journal name.'),
  publication_date: z
    .string()
    .optional()
    .describe('The publication date, in YYYY-MM-DD format.'),
  url: z.string().optional().describe('URL to the publication.'),
  description: z
    .string()
    .optional()
    .describe('Description or abstract of the publication.'),
  highlights: z
    .array(z.string())
    .optional()
    .describe('Key points about the publication as bullet points.'),
  metadata: z
    .array(
      z.object({
        key: z.string().describe('Metadata key'),
        value: z
          .unknown()
          .describe(
            'Metadata value - can be any JSON value: string, number, boolean, array, or object',
          ),
      }),
    )
    .optional()
    .describe(
      'Extracted facts (topics, methodologies, citations, impact) as key-value pairs.',
    ),
  display_order: z
    .number()
    .int()
    .optional()
    .describe('The display order of the publication item.'),
});

export const createPublicationSchema = publicationSchema.omit({ id: true });
export const updatePublicationSchema = publicationSchema.extend({
  id: z.string().describe('REQUIRED: The ID of the existing item to update.'),
});

export const awardSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  title: z.string().min(1).describe('REQUIRED: The title of the award.'),
  awarder: z
    .string()
    .optional()
    .describe('The organization or person who gave the award.'),
  date: z
    .string()
    .optional()
    .describe('The date of the award, in YYYY-MM-DD format.'),
  description: z
    .string()
    .optional()
    .describe('Description of the award and why it was received.'),
  highlights: z
    .array(z.string())
    .optional()
    .describe('Key points about the award as bullet points.'),
  metadata: z
    .array(
      z.object({
        key: z.string().describe('Metadata key'),
        value: z
          .unknown()
          .describe(
            'Metadata value - can be any JSON value: string, number, boolean, array, or object',
          ),
      }),
    )
    .optional()
    .describe(
      'Extracted facts (achievement type, recognition level, impact) as key-value pairs.',
    ),
  display_order: z
    .number()
    .int()
    .optional()
    .describe('The display order of the award item.'),
});

export const createAwardSchema = awardSchema.omit({ id: true });
export const updateAwardSchema = awardSchema.extend({
  id: z.string().describe('REQUIRED: The ID of the existing item to update.'),
});

export const volunteerExperienceSchema = z.object({
  id: z
    .string()
    .optional()
    .describe('The ID of the existing item, if updating.'),
  organization: z
    .string()
    .min(1)
    .describe('REQUIRED: The name of the organization.'),
  role: z
    .string()
    .min(1)
    .describe('REQUIRED: Your role or position in the volunteer work.'),
  cause: z.string().optional().describe('The cause or type of volunteer work.'),
  start_date: z
    .string()
    .optional()
    .describe('The start date of the volunteer work, in YYYY-MM-DD format.'),
  end_date: z
    .string()
    .optional()
    .describe('The end date of the volunteer work, in YYYY-MM-DD format.'),
  description: z
    .string()
    .optional()
    .describe('Description of the volunteer work and responsibilities.'),
  highlights: z
    .array(z.string())
    .optional()
    .describe('Key achievements and contributions as bullet points.'),
  metadata: z
    .array(
      z.object({
        key: z.string().describe('Metadata key'),
        value: z
          .unknown()
          .describe(
            'Metadata value - can be any JSON value: string, number, boolean, array, or object',
          ),
      }),
    )
    .optional()
    .describe(
      'Extracted facts (skills, impact, beneficiaries, hours) as key-value pairs.',
    ),
  display_order: z
    .number()
    .int()
    .optional()
    .describe('The display order of the volunteer experience item.'),
});

export const createVolunteerExperienceSchema = volunteerExperienceSchema.omit({
  id: true,
});
export const updateVolunteerExperienceSchema = volunteerExperienceSchema.extend(
  {
    id: z.string().describe('REQUIRED: The ID of the existing item to update.'),
  },
);
