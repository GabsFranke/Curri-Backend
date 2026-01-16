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
import { DESIGN_COORDINATOR_CONFIG } from './coordinators/design-coordinator/config';
import { PROFILE_INTERVIEWER_SPECIALIST_CONFIG } from './specialists/profile-domain/profile-interviewer/config';
import { FACT_EXTRACTOR_SPECIALIST_CONFIG } from './specialists/profile-domain/fact-extractor/config';
import { PROFILE_TAILOR_SPECIALIST_CONFIG } from './specialists/profile-domain/profile-tailor/config';
import { PROFILE_COACH_SPECIALIST_CONFIG } from './specialists/profile-domain/profile-coach/config';
import { PROFILE_CURATOR_SPECIALIST_CONFIG } from './specialists/profile-domain/profile-curator/config';
import { JOB_ANALYST_SPECIALIST_CONFIG } from './specialists/application-domain/job-analyst/config';
import { CONTENT_TAILOR_SPECIALIST_CONFIG } from './specialists/application-domain/content-tailor/config';
import { CV_ASSEMBLER_SPECIALIST_CONFIG } from './specialists/application-domain/cv-assembler/config';
import { DESIGN_DIRECTOR_SPECIALIST_CONFIG } from './specialists/design-domain/design-director/config';
import { TEMPLATE_ENGINEER_SPECIALIST_CONFIG } from './specialists/design-domain/template-engineer/config';

// Re-export all configs for testing and external use
export {
  SUPERVISOR_CONFIG,
  APPLICATION_COORDINATOR_CONFIG,
  PROFILING_COORDINATOR_CONFIG,
  DESIGN_COORDINATOR_CONFIG,
  PROFILE_INTERVIEWER_SPECIALIST_CONFIG,
  FACT_EXTRACTOR_SPECIALIST_CONFIG,
  PROFILE_TAILOR_SPECIALIST_CONFIG,
  PROFILE_COACH_SPECIALIST_CONFIG,
  PROFILE_CURATOR_SPECIALIST_CONFIG,
  JOB_ANALYST_SPECIALIST_CONFIG,
  CONTENT_TAILOR_SPECIALIST_CONFIG,
  CV_ASSEMBLER_SPECIALIST_CONFIG,
  DESIGN_DIRECTOR_SPECIALIST_CONFIG,
  TEMPLATE_ENGINEER_SPECIALIST_CONFIG,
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
  design_coordinator: DESIGN_COORDINATOR_CONFIG,
  profile_interviewer_specialist: PROFILE_INTERVIEWER_SPECIALIST_CONFIG,
  fact_extractor_specialist: FACT_EXTRACTOR_SPECIALIST_CONFIG,
  profile_tailor_specialist: PROFILE_TAILOR_SPECIALIST_CONFIG,
  profile_coach_specialist: PROFILE_COACH_SPECIALIST_CONFIG,
  profile_curator_specialist: PROFILE_CURATOR_SPECIALIST_CONFIG,
  job_analyst_specialist: JOB_ANALYST_SPECIALIST_CONFIG,
  content_tailor_specialist: CONTENT_TAILOR_SPECIALIST_CONFIG,
  cv_assembler_specialist: CV_ASSEMBLER_SPECIALIST_CONFIG,
  design_director_specialist: DESIGN_DIRECTOR_SPECIALIST_CONFIG,
  template_engineer_specialist: TEMPLATE_ENGINEER_SPECIALIST_CONFIG,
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
