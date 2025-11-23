/**
 * Build Prompt Function
 *
 * Main entry point for building agent system prompts. This function
 * loads agent configurations and composes complete prompts with
 * proper XML structure.
 */

import { AgentName } from './types';
import { getAgentConfig } from './config-registry';
import { wrapInXML } from './xml-helpers';

/**
 * Builds a complete system prompt for the specified agent
 *
 * This function:
 * 1. Loads the agent's configuration from the registry
 * 2. Retrieves all pre-composed sections from the configuration
 * 3. Wraps each section in appropriate XML tags
 * 4. Combines sections in the correct order
 * 5. Returns the complete prompt string
 *
 * @param agentName - The name of the agent to build a prompt for
 * @returns Complete system prompt string with XML structure
 *
 * @throws Error if the agent configuration is not found
 *
 * @example
 * const supervisorPrompt = buildPrompt('supervisor');
 * const cvContentPrompt = buildPrompt('cv_content_specialist');
 */
export function buildPrompt(agentName: AgentName): string {
  // Load the agent's configuration
  const config = getAgentConfig(agentName);

  // The sections are already composed in the config
  // We just need to wrap them in XML structure
  const sections = {
    identity: config.sections.identity,
    capabilities: config.sections.capabilities,
    constraints: config.sections.constraints,
    context: config.sections.context,
    workflow: config.sections.workflow,
    tool_usage: config.sections.tool_usage,
    output_format: config.sections.output_format,
    examples: config.sections.examples,
  };

  // Wrap in XML and return
  return wrapInXML(sections);
}
