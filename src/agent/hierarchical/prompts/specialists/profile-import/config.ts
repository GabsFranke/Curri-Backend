/**
 * Profile Import Specialist Configuration
 *
 * Defines the complete prompt configuration for the Profile Import Specialist.
 * This specialist extracts and structures profile data from various sources
 * like resumes, LinkedIn profiles, or other documents.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { AgentPromptConfig } from '../../types';
import {
  PROFILE_IMPORT_IDENTITY,
  PROFILE_IMPORT_CAPABILITIES,
  PROFILE_IMPORT_CONSTRAINTS,
  PROFILE_IMPORT_CONTEXT,
  PROFILE_IMPORT_WORKFLOW,
  PROFILE_IMPORT_TOOL_USAGE,
  PROFILE_IMPORT_OUTPUT_FORMAT,
  PROFILE_IMPORT_EXAMPLES,
} from './sections';

/**
 * Profile Import Specialist prompt configuration
 *
 * This configuration defines all sections of the Profile Import Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const PROFILE_IMPORT_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'profile_import_specialist',
  tier: 'specialist',
  title: 'Profile Import Specialist',
  purpose: 'Extract and structure profile data from various sources like resumes and LinkedIn profiles',
  sections: {
    identity: PROFILE_IMPORT_IDENTITY,
    capabilities: PROFILE_IMPORT_CAPABILITIES,
    constraints: PROFILE_IMPORT_CONSTRAINTS,
    context: PROFILE_IMPORT_CONTEXT,
    workflow: PROFILE_IMPORT_WORKFLOW,
    tool_usage: PROFILE_IMPORT_TOOL_USAGE,
    output_format: PROFILE_IMPORT_OUTPUT_FORMAT,
    examples: PROFILE_IMPORT_EXAMPLES,
  },
};
