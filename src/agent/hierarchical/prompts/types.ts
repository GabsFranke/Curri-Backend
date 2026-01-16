/**
 * Type definitions for the unified prompt system
 *
 * This file defines the core types and interfaces used throughout the
 * prompt building system, ensuring type safety and consistency.
 */

/**
 * Valid agent names in the hierarchical system
 */
export type AgentName =
  | 'supervisor'
  | 'application_coordinator'
  | 'design_coordinator'
  | 'profiling_coordinator'
  | 'profile_interviewer_specialist'
  | 'fact_extractor_specialist'
  | 'profile_tailor_specialist'
  | 'profile_coach_specialist'
  | 'profile_curator_specialist'
  | 'job_analyst_specialist'
  | 'content_tailor_specialist'
  | 'cv_assembler_specialist'
  | 'design_director_specialist'
  | 'template_engineer_specialist';

/**
 * Agent tier classification
 */
export type AgentTier = 'supervisor' | 'coordinator' | 'specialist';

/**
 * Configuration for an agent's prompt sections
 */
export interface AgentPromptSections {
  identity: string;
  capabilities: string;
  constraints: string;
  domain_knowledge: string;
  workflow: string;
  tool_usage: string;
  output_format: string;
  examples: string;
}

/**
 * Configuration for an agent's prompt
 */
export interface AgentPromptConfig {
  name: AgentName;
  tier: AgentTier;
  title: string;
  purpose: string;
  sections: AgentPromptSections;
}

/**
 * Shared component that can be included in prompts
 */
export interface SharedComponent {
  name: string;
  content: string;
  applicableTiers?: AgentTier[];
}
