/**
 * Unified Prompt System
 *
 * Main entry point for the hierarchical agent prompt system.
 * Exports the buildPrompt() function and related types.
 */

// Main API
export { buildPrompt } from './build-prompt';

// Types
export type {
  AgentName,
  AgentTier,
  AgentPromptConfig,
  AgentPromptSections,
  SharedComponent,
} from './types';

// Utilities (exported for testing and advanced usage)
export { wrapInTag, createSection, wrapInXML } from './xml-helpers';
export { composeSection } from './compose-section';
export {
  getAgentConfig,
  registerAgentConfig,
  getRegisteredAgents,
} from './config-registry';
