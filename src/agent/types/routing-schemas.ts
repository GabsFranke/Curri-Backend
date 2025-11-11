import { z } from 'zod';

/**
 * Routing schema for Supervisor agent (Tier 1)
 *
 * The supervisor routes to coordinator subgraphs based on the user's intent.
 * It can route to:
 * - document_coordinator: For CV creation, template design, and CV review tasks
 * - profiling_coordinator: For profile building, import, and analysis tasks
 * - __end__: When the workflow is complete
 *
 * Note: User-facing messages are generated separately via streaming LLM.
 * This schema is only for internal routing decisions.
 */
export const SupervisorRoutingSchema = z.object({
  next_coordinator: z
    .enum(['document_coordinator', 'profiling_coordinator', '__end__'])
    .describe(
      'Which coordinator to route to next, or __end__ if workflow is complete',
    ),
  reasoning: z.string().describe('Internal reasoning for routing decision'),
});

export type SupervisorRouting = z.infer<typeof SupervisorRoutingSchema>;

/**
 * Routing schema for Document Coordinator (Tier 2)
 *
 * The document coordinator routes to specialist subgraphs for CV and template operations.
 * It can route to:
 * - cv_content_specialist: For generating CV content tailored to job descriptions
 * - template_composition_specialist: For creating and customizing CV templates
 * - cv_review_specialist: For reviewing and optimizing CV content
 * - __end__: When the document task is complete
 *
 * Note: User-facing messages are generated separately via streaming LLM.
 * This schema is only for internal routing decisions.
 */
export const DocumentCoordinatorRoutingSchema = z.object({
  next_specialist: z
    .enum([
      'cv_content_specialist',
      'template_composition_specialist',
      'cv_review_specialist',
      '__end__',
    ])
    .describe(
      'Which specialist to route to next, or __end__ if task is complete',
    ),
  reasoning: z.string().describe('Why this specialist was chosen'),
});

export type DocumentCoordinatorRouting = z.infer<
  typeof DocumentCoordinatorRoutingSchema
>;

/**
 * Routing schema for Profiling Coordinator (Tier 2)
 *
 * The profiling coordinator routes to specialist subgraphs for profile operations.
 * It can route to:
 * - profile_section_specialist: For building and editing profile sections (experience, education, skills, etc.)
 * - profile_import_specialist: For importing profile data from resumes or LinkedIn
 * - profile_analysis_specialist: For analyzing and optimizing profile content
 * - __end__: When the profiling task is complete
 *
 * Note: User-facing messages are generated separately via streaming LLM.
 * This schema is only for internal routing decisions.
 */
export const ProfilingCoordinatorRoutingSchema = z.object({
  next_specialist: z
    .enum([
      'profile_section_specialist',
      'profile_import_specialist',
      'profile_analysis_specialist',
      '__end__',
    ])
    .describe(
      'Which specialist to route to next, or __end__ if task is complete',
    ),
  reasoning: z.string().describe('Why this specialist was chosen'),
});

export type ProfilingCoordinatorRouting = z.infer<
  typeof ProfilingCoordinatorRoutingSchema
>;
