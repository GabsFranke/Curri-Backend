/**
 * ProfileCurator Specialist Configuration
 *
 * Defines the complete prompt configuration for the ProfileCurator Specialist.
 * This specialist manages profile database operations with surgical precision
 * and "Enrich, Don't Duplicate" logic.
 *
 * Requirements: 2.3, 2.6, 10.1, 10.2, 10.3, 10.4, 10.5
 */

import { AgentPromptConfig } from '../../../types';
import {
  PROFILE_CURATOR_IDENTITY,
  PROFILE_CURATOR_CAPABILITIES,
  PROFILE_CURATOR_CONSTRAINTS,
  PROFILE_CURATOR_CONTEXT,
  PROFILE_CURATOR_WORKFLOW,
  PROFILE_CURATOR_TOOL_USAGE,
  PROFILE_CURATOR_OUTPUT_FORMAT,
  PROFILE_CURATOR_EXAMPLES,
} from './sections';

/**
 * ProfileCurator Specialist prompt configuration
 *
 * This configuration defines all sections of the ProfileCurator Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const PROFILE_CURATOR_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'profile_curator_specialist',
  tier: 'specialist',
  title: 'ProfileCurator Specialist',
  purpose:
    'Manage profile database operations with surgical precision and deduplication logic',
  sections: {
    identity: PROFILE_CURATOR_IDENTITY,
    capabilities: PROFILE_CURATOR_CAPABILITIES,
    constraints: PROFILE_CURATOR_CONSTRAINTS,
    domain_knowledge: PROFILE_CURATOR_CONTEXT,
    workflow: PROFILE_CURATOR_WORKFLOW,
    tool_usage: PROFILE_CURATOR_TOOL_USAGE,
    output_format: PROFILE_CURATOR_OUTPUT_FORMAT,
    examples: PROFILE_CURATOR_EXAMPLES,
  },
};
