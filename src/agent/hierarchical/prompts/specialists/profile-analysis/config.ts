/**
 * Profile Analysis Specialist Configuration
 *
 * Defines the complete prompt configuration for the Profile Analysis Specialist.
 * This specialist analyzes user profile data to identify strengths, gaps,
 * and opportunities for improvement.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { AgentPromptConfig } from '../../types';
import {
  PROFILE_ANALYSIS_IDENTITY,
  PROFILE_ANALYSIS_CAPABILITIES,
  PROFILE_ANALYSIS_CONSTRAINTS,
  PROFILE_ANALYSIS_CONTEXT,
  PROFILE_ANALYSIS_WORKFLOW,
  PROFILE_ANALYSIS_TOOL_USAGE,
  PROFILE_ANALYSIS_OUTPUT_FORMAT,
  PROFILE_ANALYSIS_EXAMPLES,
} from './sections';

/**
 * Profile Analysis Specialist prompt configuration
 *
 * This configuration defines all sections of the Profile Analysis Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const PROFILE_ANALYSIS_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'profile_analysis_specialist',
  tier: 'specialist',
  title: 'Profile Analysis Specialist',
  purpose: 'Analyze user profile data to identify strengths, gaps, and opportunities for improvement',
  sections: {
    identity: PROFILE_ANALYSIS_IDENTITY,
    capabilities: PROFILE_ANALYSIS_CAPABILITIES,
    constraints: PROFILE_ANALYSIS_CONSTRAINTS,
    context: PROFILE_ANALYSIS_CONTEXT,
    workflow: PROFILE_ANALYSIS_WORKFLOW,
    tool_usage: PROFILE_ANALYSIS_TOOL_USAGE,
    output_format: PROFILE_ANALYSIS_OUTPUT_FORMAT,
    examples: PROFILE_ANALYSIS_EXAMPLES,
  },
};
