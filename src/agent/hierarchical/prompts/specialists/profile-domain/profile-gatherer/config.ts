/**
 * ProfileGatherer Specialist Configuration
 *
 * Defines the complete prompt configuration for the ProfileGatherer Specialist.
 * This specialist focuses on consultative questioning and strategic fact discovery
 * to help users articulate their professional experiences.
 *
 * Requirements: 2.1, 2.4, 10.1, 10.2, 10.3, 10.4, 10.5
 */

import { AgentPromptConfig } from '../../../types';
import {
  PROFILE_GATHERER_IDENTITY,
  PROFILE_GATHERER_CAPABILITIES,
  PROFILE_GATHERER_CONSTRAINTS,
  PROFILE_GATHERER_CONTEXT,
  PROFILE_GATHERER_WORKFLOW,
  PROFILE_GATHERER_TOOL_USAGE,
  PROFILE_GATHERER_OUTPUT_FORMAT,
  PROFILE_GATHERER_EXAMPLES,
} from './sections';

/**
 * ProfileGatherer Specialist prompt configuration
 *
 * This configuration defines all sections of the ProfileGatherer Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const PROFILE_GATHERER_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'profile_gatherer_specialist',
  tier: 'specialist',
  title: 'ProfileGatherer Specialist',
  purpose:
    'Ask strategic questions to help users articulate their professional experiences and gather concrete facts',
  sections: {
    identity: PROFILE_GATHERER_IDENTITY,
    capabilities: PROFILE_GATHERER_CAPABILITIES,
    constraints: PROFILE_GATHERER_CONSTRAINTS,
    domain_knowledge: PROFILE_GATHERER_CONTEXT,
    workflow: PROFILE_GATHERER_WORKFLOW,
    tool_usage: PROFILE_GATHERER_TOOL_USAGE,
    output_format: PROFILE_GATHERER_OUTPUT_FORMAT,
    examples: PROFILE_GATHERER_EXAMPLES,
  },
};
