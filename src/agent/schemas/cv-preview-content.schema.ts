import { z } from 'zod';

const PersonalDetailsSchema = z.object({
  full_name: z.string(),
  target_job_title: z.string().optional(),
  email: z.string().email(),
  phone: z.string(),
  address: z.string().optional(),
  linkedin_url: z.string().url().optional(),
  github_url: z.string().url().optional(),
  portfolio_url: z.string().url().optional(),
  website_url: z.string().url().optional(),
});

const ExperienceItemSchema = z.object({
  job_title: z.string(),
  company_name: z.string(),
  location: z.string().optional(),
  start_date: z.string(), // Consider more specific date validation if needed
  end_date: z.string(), // e.g., "YYYY-MM", "Month YYYY", or "Present"
  description: z.string(),
  highlights: z.array(z.string()).optional(),
});

const EducationItemSchema = z.object({
  institution_name: z.string(),
  degree_name: z.string(),
  field_of_study: z.string().optional(),
  start_date: z.string().optional(),
  end_date: z.string().optional(),
  gpa: z.string().optional(),
  description: z.string().optional(),
});

const ProjectItemSchema = z.object({
  project_name: z.string(),
  role: z.string().optional(),
  project_url: z.string().url().optional(),
  repository_url: z.string().url().optional(),
  start_date: z.string().optional(),
  end_date: z.string().optional(),
  description: z.string(),
  technologies_used: z.array(z.string()).optional(),
  highlights: z.array(z.string()).optional(),
});

const SkillCategorySchema = z.object({
  category_name: z.string(),
  skill_list: z.array(z.string()),
});

const SkillsSchema = z.object({
  summary_text: z.string().optional(),
  categorized: z.array(SkillCategorySchema),
});

const CertificationItemSchema = z.object({
  name: z.string(),
  issuing_organization: z.string(),
  credential_id: z.string().optional(),
  credential_url: z.string().url().optional(),
  date_obtained: z.string().optional(),
  expiration_date: z.string().optional(),
});

const AwardItemSchema = z.object({
  name: z.string(),
  awarding_body: z.string(),
  date_awarded: z.string().optional(),
  description: z.string().optional(),
});

const PublicationItemSchema = z.object({
  title: z.string(),
  publisher_or_conference: z.string(),
  publication_date: z.string(),
  url: z.string().url().optional(),
  description: z.string().optional(),
});

const VolunteerExperienceItemSchema = z.object({
  organization_name: z.string(),
  role: z.string(),
  cause: z.string().optional(),
  start_date: z.string().optional(),
  end_date: z.string().optional(),
  description: z.string(),
  highlights: z.array(z.string()).optional(),
});

const LanguageItemSchema = z.object({
  language_name: z.string(),
  proficiency: z.string(), // e.g., "Native", "Fluent", "Conversational"
});

const ReferencesSchema = z.object({
  text: z.string().optional(), // e.g., "Available upon request"
});

const CustomSectionObjectSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  date: z.string().optional(),
});

const CustomSectionSchema = z.object({
  section_title: z.string(),
  section_content_type: z.enum(['text', 'list_of_strings', 'list_of_objects']),
  content_text: z.string().optional(),
  content_list: z.array(z.string()).optional(),
  content_objects: z.array(CustomSectionObjectSchema).optional(),
});

export const CvPreviewContentSchema = z.object({
  personal_details: PersonalDetailsSchema,
  summary: z.string(),
  experience: z.array(ExperienceItemSchema),
  education: z.array(EducationItemSchema),
  projects: z.array(ProjectItemSchema).optional(),
  skills: SkillsSchema,
  certifications: z.array(CertificationItemSchema).optional(),
  awards: z.array(AwardItemSchema).optional(),
  publications: z.array(PublicationItemSchema).optional(),
  volunteer_experience: z.array(VolunteerExperienceItemSchema).optional(),
  languages: z.array(LanguageItemSchema).optional(),
  references: ReferencesSchema.optional(),
  custom_sections: z.array(CustomSectionSchema).optional(),
});

export type CvPreviewContentType = z.infer<typeof CvPreviewContentSchema>;
