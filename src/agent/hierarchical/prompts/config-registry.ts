/**
 * Agent Configuration Registry
 *
 * Central registry of all agent configurations. This file imports and
 * exports all agent configs, providing a single source of truth for
 * the buildPrompt() function.
 */

import { AgentName, AgentPromptConfig } from './types';
import { SUPERVISOR_CONFIG } from './supervisor/config';
import { APPLICATION_COORDINATOR_CONFIG } from './coordinators/application-coordinator/config';
import { PROFILING_COORDINATOR_CONFIG } from './coordinators/profiling-coordinator/config';
import { CV_CONTENT_SPECIALIST_CONFIG } from './specialists/cv-content/config';
import { CV_REVIEW_SPECIALIST_CONFIG } from './specialists/cv-review/config';
import { DOCUMENT_METADATA_SPECIALIST_CONFIG } from './specialists/document-metadata/config';
import { TEMPLATE_COMPOSITION_SPECIALIST_CONFIG } from './specialists/template-composition/config';
import { PROFILE_ANALYSIS_SPECIALIST_CONFIG } from './specialists/profile-analysis/config';
import { PROFILE_IMPORT_SPECIALIST_CONFIG } from './specialists/profile-import/config';
import { PROFILE_METADATA_SPECIALIST_CONFIG } from './specialists/profile-metadata/config';
import { PROFILE_SECTION_SPECIALIST_CONFIG } from './specialists/profile-section/config';

// Re-export all configs for testing and external use
export {
  SUPERVISOR_CONFIG,
  APPLICATION_COORDINATOR_CONFIG,
  PROFILING_COORDINATOR_CONFIG,
  CV_CONTENT_SPECIALIST_CONFIG,
  CV_REVIEW_SPECIALIST_CONFIG,
  DOCUMENT_METADATA_SPECIALIST_CONFIG,
  TEMPLATE_COMPOSITION_SPECIALIST_CONFIG,
  PROFILE_ANALYSIS_SPECIALIST_CONFIG,
  PROFILE_IMPORT_SPECIALIST_CONFIG,
  PROFILE_METADATA_SPECIALIST_CONFIG,
  PROFILE_SECTION_SPECIALIST_CONFIG,
};

/**
 * Registry mapping agent names to their configurations
 *
 * This will be populated as agent configurations are created.
 * For now, it's an empty registry that will be filled during
 * the implementation of skeleton prompts.
 */
const configRegistry: Partial<Record<AgentName, AgentPromptConfig>> = {
  supervisor: SUPERVISOR_CONFIG,
  application_coordinator: APPLICATION_COORDINATOR_CONFIG,
  profiling_coordinator: PROFILING_COORDINATOR_CONFIG,
  cv_content_specialist: CV_CONTENT_SPECIALIST_CONFIG,
  cv_review_specialist: CV_REVIEW_SPECIALIST_CONFIG,
  document_metadata_specialist: DOCUMENT_METADATA_SPECIALIST_CONFIG,
  template_composition_specialist: TEMPLATE_COMPOSITION_SPECIALIST_CONFIG,
  profile_analysis_specialist: PROFILE_ANALYSIS_SPECIALIST_CONFIG,
  profile_import_specialist: PROFILE_IMPORT_SPECIALIST_CONFIG,
  profile_metadata_specialist: PROFILE_METADATA_SPECIALIST_CONFIG,
  profile_section_specialist: PROFILE_SECTION_SPECIALIST_CONFIG,
  // Additional configurations will be added here as they are created
};

/**
 * Retrieves the configuration for a specific agent
 *
 * @param agentName - The name of the agent
 * @returns The agent's prompt configuration
 * @throws Error if the agent configuration is not found
 */
export function getAgentConfig(agentName: AgentName): AgentPromptConfig {
  const config = configRegistry[agentName];

  if (!config) {
    throw new Error(
      `Agent configuration not found for: ${agentName}. ` +
        `Available agents: ${Object.keys(configRegistry).join(', ')}`,
    );
  }

  return config;
}

/**
 * Registers an agent configuration
 *
 * This function is used internally to add agent configurations to the registry.
 *
 * @param config - The agent configuration to register
 */
export function registerAgentConfig(config: AgentPromptConfig): void {
  configRegistry[config.name] = config;
}

/**
 * Gets all registered agent names
 *
 * @returns Array of registered agent names
 */
export function getRegisteredAgents(): AgentName[] {
  return Object.keys(configRegistry) as AgentName[];
}
