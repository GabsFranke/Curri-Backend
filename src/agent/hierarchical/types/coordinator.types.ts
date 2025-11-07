import { z } from 'zod';

/**
 * Response structure for coordinator tool invocations
 */
export interface CoordinatorToolResponse {
  success: boolean;
  output: string; // Human-readable summary for parent agent
  artifacts?: {
    cvId?: string;
    templateId?: string;
    profileData?: Record<string, unknown>;
    [key: string]: unknown;
  };
}

/**
 * Schema for Document Coordinator tool input
 */
export const DocumentCoordinatorSchema = z.object({
  task: z
    .enum(['create_cv', 'edit_cv', 'create_template', 'review_cv'])
    .describe('The document operation to perform'),

  query: z.string().describe('Natural language description of the task'),

  context: z
    .object({
      jobDescription: z.string().optional(),
      cvId: z.string().optional(),
      templateId: z.string().optional(),
      imageUrl: z.string().optional(),
    })
    .optional()
    .describe('Additional context for the operation'),
});

export type DocumentCoordinatorInput = z.infer<
  typeof DocumentCoordinatorSchema
>;

/**
 * Schema for Profiling Coordinator tool input
 */
export const ProfilingCoordinatorSchema = z.object({
  task: z
    .enum(['manage_profile', 'import_resume', 'analyze_profile'])
    .describe('The profiling operation to perform'),

  query: z.string().describe('Natural language description of the task'),

  context: z
    .object({
      fileUrl: z.string().optional(),
      sectionToAnalyze: z.string().optional(),
    })
    .optional()
    .describe('Additional context for the operation'),
});

export type ProfilingCoordinatorInput = z.infer<
  typeof ProfilingCoordinatorSchema
>;
