/**
 * ProfileTailor Specialist Configuration
 *
 * Defines the complete prompt configuration for the ProfileTailor Specialist.
 * This specialist enhances profile content, generates highlights, and ensures quality.
 *
 */

import { AgentPromptConfig } from '../../../types';
import {
  PROFILE_TAILOR_IDENTITY,
  PROFILE_TAILOR_CAPABILITIES,
  PROFILE_TAILOR_CONSTRAINTS,
  PROFILE_TAILOR_CONTEXT,
  PROFILE_TAILOR_WORKFLOW,
  PROFILE_TAILOR_TOOL_USAGE,
  PROFILE_TAILOR_OUTPUT_FORMAT,
  PROFILE_TAILOR_EXAMPLES,
} from './sections';

/**
 * ProfileTailor Specialist prompt configuration
 *
 * This configuration defines all sections of the ProfileTailor Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const PROFILE_TAILOR_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'profile_tailor_specialist',
  tier: 'specialist',
  title: 'ProfileTailor Specialist',
  purpose:
    'Enhance profile descriptions, generate compelling highlights, and ensure content quality and consistency',
  sections: {
    identity: PROFILE_TAILOR_IDENTITY,
    capabilities: PROFILE_TAILOR_CAPABILITIES,
    constraints: PROFILE_TAILOR_CONSTRAINTS,
    domain_knowledge: PROFILE_TAILOR_CONTEXT,
    workflow: PROFILE_TAILOR_WORKFLOW,
    tool_usage: PROFILE_TAILOR_TOOL_USAGE,
    output_format: PROFILE_TAILOR_OUTPUT_FORMAT,
    examples: PROFILE_TAILOR_EXAMPLES,
  },
};
