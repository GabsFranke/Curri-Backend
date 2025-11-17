import { z } from 'zod';

/**
 * Flexible Metadata Extraction Schemas
 *
 * Schemas for extracting structured metadata from various text sources:
 * - Resume/CV text
 * - PDF extracted text
 * - User input
 * - Job descriptions
 *
 * Organized by item/section to maintain context and relationships.
 * Flexible to allow agent to identify new key-value pairs.
 */

// ============================================================================
// Base Metadata Schemas (Flexible)
// ============================================================================

export const SkillMetadataSchema = z
  .object({
    name: z.string().describe('Skill name'),
    category: z.string().optional().describe('Skill category'),
    proficiency: z.string().optional().describe('Proficiency level'),
  })
  .passthrough(); // Allow additional properties

export const TechnologyMetadataSchema = z
  .object({
    name: z.string().describe('Technology or tool name'),
    category: z.string().optional().describe('Technology category'),
  })
  .passthrough(); // Allow additional properties

export const MetricMetadataSchema = z
  .object({
    value: z.string().describe('Metric value (e.g., "50%", "1M", "$2.5M")'),
    description: z.string().describe('What the metric represents'),
    context: z.string().optional().describe('Additional context'),
  })
  .passthrough(); // Allow additional properties

export const HighlightMetadataSchema = z
  .object({
    description: z.string().describe('Achievement or highlight description'),
    impact: z.string().optional().describe('Impact or result'),
    metrics: z.array(MetricMetadataSchema).optional(),
  })
  .passthrough(); // Allow additional properties

// ============================================================================
// Section-Specific Metadata Schemas (Organized by Item)
// ============================================================================

/**
 * Experience Item Metadata (Flexible)
 * Organized per job/position
 */
export const ExperienceItemMetadataSchema = z
  .object({
    // Identifying information
    company: z.string().optional().describe('Company name'),
    position: z.string().optional().describe('Job title/position'),
    location: z
      .object({
        city: z.string().optional(),
        state: z.string().optional(),
        country: z.string().optional(),
        remote: z.boolean().optional(),
      })
      .passthrough()
      .optional(),
    dates: z
      .object({
        startDate: z
          .string()
          .optional()
          .describe('Start date (YYYY-MM format)'),
        endDate: z
          .string()
          .optional()
          .describe('End date (YYYY-MM format or "Present")'),
        duration: z
          .string()
          .optional()
          .describe('Duration (e.g., "2 years 3 months")'),
      })
      .passthrough()
      .optional(),

    // Metadata specific to this experience
    skills: z.array(SkillMetadataSchema).optional().describe('Skills used'),
    technologies: z
      .array(TechnologyMetadataSchema)
      .optional()
      .describe('Technologies used'),
    highlights: z
      .array(HighlightMetadataSchema)
      .optional()
      .describe('Key achievements'),
    responsibilities: z
      .array(z.string())
      .optional()
      .describe('Key responsibilities'),

    // Additional context
    industry: z.string().optional().describe('Company industry'),
    companySize: z.string().optional().describe('Company size'),
    employmentType: z.string().optional().describe('Employment type'),
  })
  .passthrough(); // Allow additional properties

/**
 * Education Item Metadata (Flexible)
 * Organized per degree/program
 */
export const EducationItemMetadataSchema = z
  .object({
    // Identifying information
    institution: z.string().optional().describe('Educational institution'),
    degree: z.string().optional().describe('Degree type'),
    field: z.string().optional().describe('Field of study'),
    location: z
      .object({
        city: z.string().optional(),
        state: z.string().optional(),
        country: z.string().optional(),
      })
      .passthrough()
      .optional(),
    dates: z
      .object({
        startDate: z
          .string()
          .optional()
          .describe('Start date (YYYY-MM format)'),
        endDate: z
          .string()
          .optional()
          .describe('End date (YYYY-MM format or "Present")'),
        graduationDate: z
          .string()
          .optional()
          .describe('Graduation date (YYYY-MM format)'),
      })
      .passthrough()
      .optional(),

    // Metadata specific to this education
    gpa: z.string().optional(),
    honors: z.array(z.string()).optional().describe('Honors and awards'),
    relevantCoursework: z
      .array(z.string())
      .optional()
      .describe('Relevant courses'),
    highlights: z
      .array(HighlightMetadataSchema)
      .optional()
      .describe('Academic achievements'),
    skills: z.array(SkillMetadataSchema).optional().describe('Skills gained'),
    technologies: z
      .array(TechnologyMetadataSchema)
      .optional()
      .describe('Technologies learned'),
  })
  .passthrough(); // Allow additional properties

/**
 * Project Item Metadata (Flexible)
 * Organized per project
 */
export const ProjectItemMetadataSchema = z
  .object({
    // Identifying information
    name: z.string().optional().describe('Project name'),
    role: z.string().optional().describe('Your role in the project'),
    dates: z
      .object({
        startDate: z
          .string()
          .optional()
          .describe('Start date (YYYY-MM format)'),
        endDate: z
          .string()
          .optional()
          .describe('End date (YYYY-MM format or "Present")'),
      })
      .passthrough()
      .optional(),

    // Metadata specific to this project
    description: z.string().optional().describe('Project description'),
    technologies: z
      .array(TechnologyMetadataSchema)
      .optional()
      .describe('Technologies used'),
    skills: z
      .array(SkillMetadataSchema)
      .optional()
      .describe('Skills demonstrated'),
    highlights: z
      .array(HighlightMetadataSchema)
      .optional()
      .describe('Key achievements'),
    url: z.string().optional().describe('Project URL or repository'),
    category: z.string().optional().describe('Project category'),
  })
  .passthrough(); // Allow additional properties

/**
 * Certification Item Metadata (Flexible)
 * Organized per certification
 */
export const CertificationItemMetadataSchema = z
  .object({
    name: z.string().optional().describe('Certification name'),
    issuer: z.string().optional().describe('Issuing organization'),
    date: z.string().optional().describe('Date obtained (YYYY-MM format)'),
    expiryDate: z.string().optional().describe('Expiry date (YYYY-MM format)'),
    credentialId: z.string().optional(),
    url: z.string().optional().describe('Verification URL'),
    skills: z
      .array(SkillMetadataSchema)
      .optional()
      .describe('Skills validated'),
  })
  .passthrough(); // Allow additional properties

/**
 * Award Item Metadata (Flexible)
 * Organized per award
 */
export const AwardItemMetadataSchema = z
  .object({
    title: z.string().optional().describe('Award title'),
    issuer: z.string().optional().describe('Issuing organization'),
    date: z.string().optional().describe('Date received (YYYY-MM format)'),
    description: z.string().optional().describe('Award description'),
    highlights: z
      .array(HighlightMetadataSchema)
      .optional()
      .describe('Achievement details'),
  })
  .passthrough(); // Allow additional properties

/**
 * Publication Item Metadata (Flexible)
 * Organized per publication
 */
export const PublicationItemMetadataSchema = z
  .object({
    title: z.string().optional().describe('Publication title'),
    authors: z.array(z.string()).optional().describe('List of authors'),
    publisher: z.string().optional().describe('Publisher or venue'),
    date: z.string().optional().describe('Publication date (YYYY-MM format)'),
    url: z.string().optional().describe('Publication URL or DOI'),
    description: z.string().optional().describe('Brief description'),
    type: z.string().optional().describe('Publication type'),
  })
  .passthrough(); // Allow additional properties

/**
 * Volunteer Item Metadata (Flexible)
 * Organized per volunteer experience
 */
export const VolunteerItemMetadataSchema = z
  .object({
    organization: z.string().optional().describe('Organization name'),
    role: z.string().optional().describe('Volunteer role/position'),
    dates: z
      .object({
        startDate: z
          .string()
          .optional()
          .describe('Start date (YYYY-MM format)'),
        endDate: z
          .string()
          .optional()
          .describe('End date (YYYY-MM format or "Present")'),
      })
      .passthrough()
      .optional(),
    description: z.string().optional().describe('Role description'),
    highlights: z
      .array(HighlightMetadataSchema)
      .optional()
      .describe('Key contributions'),
    skills: z
      .array(SkillMetadataSchema)
      .optional()
      .describe('Skills used or developed'),
  })
  .passthrough(); // Allow additional properties

// ============================================================================
// Complete Extraction Schema (Organized by Section, Flexible)
// ============================================================================

/**
 * Complete metadata extraction organized by section and item
 * Each section contains an array of items with their associated metadata
 * Flexible to allow agent to identify new key-value pairs
 */
export const ExtractedMetadataSchema = z
  .object({
    sourceType: z.string().optional().describe('Type of source text analyzed'),

    // Profile sections organized by item
    experience: z
      .array(ExperienceItemMetadataSchema)
      .optional()
      .describe('Work experience items with metadata'),
    education: z
      .array(EducationItemMetadataSchema)
      .optional()
      .describe('Education items with metadata'),
    projects: z
      .array(ProjectItemMetadataSchema)
      .optional()
      .describe('Project items with metadata'),
    certifications: z
      .array(CertificationItemMetadataSchema)
      .optional()
      .describe('Certification items with metadata'),
    awards: z
      .array(AwardItemMetadataSchema)
      .optional()
      .describe('Award items with metadata'),
    publications: z
      .array(PublicationItemMetadataSchema)
      .optional()
      .describe('Publication items with metadata'),
    volunteer: z
      .array(VolunteerItemMetadataSchema)
      .optional()
      .describe('Volunteer experience items with metadata'),

    // Global metadata (not tied to specific items)
    globalSkills: z
      .array(SkillMetadataSchema)
      .optional()
      .describe('Skills mentioned globally (not tied to specific experience)'),
    globalTechnologies: z
      .array(TechnologyMetadataSchema)
      .optional()
      .describe(
        'Technologies mentioned globally (not tied to specific experience)',
      ),

    // Summary and context
    summary: z
      .string()
      .optional()
      .describe('Brief summary of the extracted information'),
    extractionNotes: z
      .string()
      .optional()
      .describe('Any notes about the extraction process or ambiguities'),
  })
  .passthrough(); // Allow additional properties the agent identifies

export type ExtractedMetadata = z.infer<typeof ExtractedMetadataSchema>;

// Export individual item types for convenience
export type ExperienceItemMetadata = z.infer<
  typeof ExperienceItemMetadataSchema
>;
export type EducationItemMetadata = z.infer<typeof EducationItemMetadataSchema>;
export type ProjectItemMetadata = z.infer<typeof ProjectItemMetadataSchema>;
export type CertificationItemMetadata = z.infer<
  typeof CertificationItemMetadataSchema
>;
export type AwardItemMetadata = z.infer<typeof AwardItemMetadataSchema>;
export type PublicationItemMetadata = z.infer<
  typeof PublicationItemMetadataSchema
>;
export type VolunteerItemMetadata = z.infer<typeof VolunteerItemMetadataSchema>;
