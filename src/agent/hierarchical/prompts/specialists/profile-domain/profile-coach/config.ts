/**
 * ProfileCoach Specialist Configuration
 *
 * Defines the complete prompt configuration for the ProfileCoach Specialist.
 * This specialist provides career guidance, strategic advice, and interview preparation.
 *
 */

import { AgentPromptConfig } from '../../../types';
import {
  PROFILE_COACH_IDENTITY,
  PROFILE_COACH_CAPABILITIES,
  PROFILE_COACH_CONSTRAINTS,
  PROFILE_COACH_CONTEXT,
  PROFILE_COACH_WORKFLOW,
  PROFILE_COACH_TOOL_USAGE,
  PROFILE_COACH_OUTPUT_FORMAT,
  PROFILE_COACH_EXAMPLES,
} from './sections';

/**
 * ProfileCoach Specialist prompt configuration
 *
 * This configuration defines all sections of the ProfileCoach Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const PROFILE_COACH_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'profile_coach_specialist',
  tier: 'specialist',
  title: 'ProfileCoach Specialist',
  purpose:
    'Provide career guidance, strategic advice, interview preparation, and personal career coaching',
  sections: {
    identity: PROFILE_COACH_IDENTITY,
    capabilities: PROFILE_COACH_CAPABILITIES,
    constraints: PROFILE_COACH_CONSTRAINTS,
    domain_knowledge: PROFILE_COACH_CONTEXT,
    workflow: PROFILE_COACH_WORKFLOW,
    tool_usage: PROFILE_COACH_TOOL_USAGE,
    output_format: PROFILE_COACH_OUTPUT_FORMAT,
    examples: PROFILE_COACH_EXAMPLES,
  },
};
