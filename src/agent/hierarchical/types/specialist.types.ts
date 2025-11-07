import { z } from 'zod';

/**
 * Response structure for specialist tool invocations
 */
export interface SpecialistToolResponse {
  success: boolean;
  output: string; // Human-readable summary for parent coordinator
  artifacts?: {
    cvId?: string;
    templateId?: string;
    profileData?: Record<string, unknown>;
    [key: string]: unknown;
  };
}

/**
 * Schema for CV Content Specialist tool input
 */
export const CVContentSpecialistSchema = z.object({
  query: z.string().describe('Description of CV content to generate'),

  context: z
    .object({
      cvId: z.string().optional(),
      jobDescription: z.string().optional(),
      sectionsToGenerate: z.array(z.string()).optional(),
    })
    .optional(),
});

export type CVContentSpecialistInput = z.infer<
  typeof CVContentSpecialistSchema
>;

/**
 * Schema for Template Composition Specialist tool input
 */
export const TemplateCompositionSpecialistSchema = z.object({
  query: z.string().describe('Description of template to create or modify'),

  context: z
    .object({
      templateId: z.string().optional(),
      imageUrl: z.string().optional(),
      stylePreferences: z.array(z.string()).optional(),
    })
    .optional(),
});

export type TemplateCompositionSpecialistInput = z.infer<
  typeof TemplateCompositionSpecialistSchema
>;

/**
 * Schema for CV Review Specialist tool input
 */
export const CVReviewSpecialistSchema = z.object({
  query: z.string().describe('Description of CV review to perform'),

  context: z
    .object({
      cvId: z.string().optional(),
    })
    .optional(),
});

export type CVReviewSpecialistInput = z.infer<typeof CVReviewSpecialistSchema>;

/**
 * Schema for Profile Section Specialist tool input
 */
export const ProfileSectionSpecialistSchema = z.object({
  query: z.string().describe('Description of profile operation to perform'),

  context: z
    .object({
      sectionType: z.string().optional(),
      itemId: z.string().optional(),
    })
    .optional(),
});

export type ProfileSectionSpecialistInput = z.infer<
  typeof ProfileSectionSpecialistSchema
>;

/**
 * Schema for Profile Import Specialist tool input
 */
export const ProfileImportSpecialistSchema = z.object({
  query: z.string().describe('Description of import operation to perform'),

  context: z
    .object({
      fileUrl: z.string().optional(),
      fileType: z.enum(['pdf', 'docx']).optional(),
    })
    .optional(),
});

export type ProfileImportSpecialistInput = z.infer<
  typeof ProfileImportSpecialistSchema
>;

/**
 * Schema for Profile Analysis Specialist tool input
 */
export const ProfileAnalysisSpecialistSchema = z.object({
  query: z.string().describe('Description of analysis to perform'),

  context: z
    .object({
      sectionToAnalyze: z.string().optional(),
    })
    .optional(),
});

export type ProfileAnalysisSpecialistInput = z.infer<
  typeof ProfileAnalysisSpecialistSchema
>;

/**
 * Schema for Profile Metadata Specialist tool input
 */
export const ProfileMetadataSpecialistSchema = z.object({
  text: z.string().describe('Text to extract metadata from'),

  context: z
    .object({
      source: z
        .enum([
          'resume_import',
          'user_input',
          'job_description',
          'profile_section',
        ])
        .optional()
        .describe('Source of the text for context-aware extraction'),
      section: z
        .string()
        .optional()
        .describe('Profile section type if applicable'),
    })
    .optional(),
});

export type ProfileMetadataSpecialistInput = z.infer<
  typeof ProfileMetadataSpecialistSchema
>;
