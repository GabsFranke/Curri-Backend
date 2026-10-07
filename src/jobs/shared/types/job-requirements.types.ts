import { z } from 'zod';
import { JobListing } from '../../types/job.types';

export type { JobListing };

/**
 * Seniority levels including "junior" for LLM extraction.
 * Extends the base type used in CachedJobRequirements.
 */
export type SeniorityLevel =
  | 'entry'
  | 'junior'
  | 'mid'
  | 'senior'
  | 'lead'
  | 'executive';

/**
 * Structured requirements extracted from a job description by the LLM.
 * Includes extraction metadata (confidence, timestamp, model used).
 */
export interface ExtractedRequirements {
  mustHaveSkills: string[];
  niceToHaveSkills: string[];
  minYearsExperience: number;
  seniorityLevel: SeniorityLevel;
  domain: string;
  roleCategory: string;
  /** Confidence score from 0.0 (keyword fallback) to 1.0 (highly confident LLM extraction) */
  confidence: number;
  /** When the extraction was performed */
  extractedAt: Date;
  /** Model identifier used for extraction */
  modelUsed: string;
}

/**
 * Zod schema for validating the LLM's structured output.
 * This is the schema the LLM is prompted to produce JSON matching.
 */
export const LlmExtractedRequirementsSchema = z.object({
  mustHaveSkills: z
    .array(z.string().min(1))
    .min(1, 'At least one must-have skill is required')
    .describe(
      'Essential skills and qualifications required for the role. Each should be a specific, searchable skill name.',
    ),
  niceToHaveSkills: z
    .array(z.string().min(1))
    .default([])
    .describe(
      'Preferred but not required skills. These are "bonus" qualifications.',
    ),
  minYearsExperience: z
    .number()
    .int()
    .min(0)
    .max(50)
    .optional()
    .default(0)
    .describe(
      'Minimum years of experience required. Omit if not specified in the description.',
    ),
  seniorityLevel: z
    .enum(['entry', 'junior', 'mid', 'senior', 'lead', 'executive'])
    .describe(
      'The seniority level implied by the job title, required experience, and responsibilities.',
    ),
  domain: z
    .string()
    .optional()
    .default('')
    .describe(
      'The industry domain or sector (e.g., "Healthcare", "FinTech", "E-commerce", "SaaS"). Omit if unclear.',
    ),
  roleCategory: z
    .string()
    .optional()
    .default('')
    .describe(
      'The functional role category (e.g., "Engineering", "Design", "Product Management", "Data Science"). Omit if unclear.',
    ),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe(
      'Your confidence in the accuracy of this extraction, from 0.0 (completely uncertain) to 1.0 (highly confident). Lower if the description is vague or missing key information.',
    ),
});

export type LlmExtractedRequirements = z.infer<
  typeof LlmExtractedRequirementsSchema
>;

/**
 * Cached job requirements — stored in the database and returned by RequirementExtractorService.
 * Keyed by `RequirementExtractorService.hashFor` (title, company and
 * description) for cross-user deduplication.
 */
export interface CachedJobRequirements {
  /** Unique cache entry ID */
  id: string;
  /** Cache key from `RequirementExtractorService.hashFor` */
  jobHash: string;
  /** The extracted requirements */
  requirements: ExtractedRequirements;
  /** When this cache entry was created */
  createdAt: Date;
  /** When this cache entry was last updated */
  updatedAt: Date;
}
