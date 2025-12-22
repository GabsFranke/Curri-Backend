/**
 * ProfileInterviewer Specialist Configuration
 *
 * Defines the complete prompt configuration for the ProfileInterviewer Specialist.
 * This specialist focuses on consultative questioning and strategic fact discovery
 * to help users articulate their professional experiences.
 *
 * Requirements: 2.1, 2.4, 10.1, 10.2, 10.3, 10.4, 10.5
 */

import { AgentPromptConfig } from '../../../types';
import {
  PROFILE_INTERVIEWER_IDENTITY,
  PROFILE_INTERVIEWER_CAPABILITIES,
  PROFILE_INTERVIEWER_CONSTRAINTS,
  PROFILE_INTERVIEWER_CONTEXT,
  PROFILE_INTERVIEWER_WORKFLOW,
  PROFILE_INTERVIEWER_TOOL_USAGE,
  PROFILE_INTERVIEWER_OUTPUT_FORMAT,
  PROFILE_INTERVIEWER_EXAMPLES,
} from './sections';

/**
 * ProfileInterviewer Specialist prompt configuration
 *
 * This configuration defines all sections of the ProfileInterviewer Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const PROFILE_INTERVIEWER_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'profile_interviewer_specialist',
  tier: 'specialist',
  title: 'ProfileInterviewer Specialist',
  purpose:
    'Ask strategic questions to help users articulate their professional experiences and gather concrete facts',
  sections: {
    identity: PROFILE_INTERVIEWER_IDENTITY,
    capabilities: PROFILE_INTERVIEWER_CAPABILITIES,
    constraints: PROFILE_INTERVIEWER_CONSTRAINTS,
    domain_knowledge: PROFILE_INTERVIEWER_CONTEXT,
    workflow: PROFILE_INTERVIEWER_WORKFLOW,
    tool_usage: PROFILE_INTERVIEWER_TOOL_USAGE,
    output_format: PROFILE_INTERVIEWER_OUTPUT_FORMAT,
    examples: PROFILE_INTERVIEWER_EXAMPLES,
  },
};
