/**
 * Profile Section Specialist Configuration
 *
 * Defines the complete prompt configuration for the Profile Section Specialist.
 * This specialist manages individual profile sections like experience,
 * education, skills, projects, certifications, awards, publications, and volunteer work.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { AgentPromptConfig } from '../../types';
import {
  PROFILE_SECTION_IDENTITY,
  PROFILE_SECTION_CAPABILITIES,
  PROFILE_SECTION_CONSTRAINTS,
  PROFILE_SECTION_CONTEXT,
  PROFILE_SECTION_WORKFLOW,
  PROFILE_SECTION_TOOL_USAGE,
  PROFILE_SECTION_OUTPUT_FORMAT,
  PROFILE_SECTION_EXAMPLES,
} from './sections';

/**
 * Profile Section Specialist prompt configuration
 *
 * This configuration defines all sections of the Profile Section Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const PROFILE_SECTION_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'profile_section_specialist',
  tier: 'specialist',
  title: 'Profile Section Specialist',
  purpose: 'Manage individual profile sections like experience, education, skills, and projects',
  sections: {
    identity: PROFILE_SECTION_IDENTITY,
    capabilities: PROFILE_SECTION_CAPABILITIES,
    constraints: PROFILE_SECTION_CONSTRAINTS,
    context: PROFILE_SECTION_CONTEXT,
    workflow: PROFILE_SECTION_WORKFLOW,
    tool_usage: PROFILE_SECTION_TOOL_USAGE,
    output_format: PROFILE_SECTION_OUTPUT_FORMAT,
    examples: PROFILE_SECTION_EXAMPLES,
  },
};
