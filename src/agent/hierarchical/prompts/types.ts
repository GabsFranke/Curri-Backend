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
  | 'profiling_coordinator'
  | 'cv_content_specialist'
  | 'cv_review_specialist'
  | 'document_metadata_specialist'
  | 'profile_analysis_specialist'
  | 'profile_import_specialist'
  | 'profile_metadata_specialist'
  | 'profile_section_specialist'
  | 'template_composition_specialist';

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
  context: string;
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
