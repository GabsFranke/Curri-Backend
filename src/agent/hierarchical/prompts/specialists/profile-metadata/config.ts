/**
 * Profile Metadata Specialist Configuration
 *
 * Defines the complete prompt configuration for the Profile Metadata Specialist.
 * This specialist manages profile-level metadata like personal information,
 * contact details, and profile settings.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { AgentPromptConfig } from '../../types';
import {
  PROFILE_METADATA_IDENTITY,
  PROFILE_METADATA_CAPABILITIES,
  PROFILE_METADATA_CONSTRAINTS,
  PROFILE_METADATA_CONTEXT,
  PROFILE_METADATA_WORKFLOW,
  PROFILE_METADATA_TOOL_USAGE,
  PROFILE_METADATA_OUTPUT_FORMAT,
  PROFILE_METADATA_EXAMPLES,
} from './sections';

/**
 * Profile Metadata Specialist prompt configuration
 *
 * This configuration defines all sections of the Profile Metadata Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const PROFILE_METADATA_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'profile_metadata_specialist',
  tier: 'specialist',
  title: 'Profile Metadata Specialist',
  purpose: 'Manage profile-level metadata like personal information, contact details, and settings',
  sections: {
    identity: PROFILE_METADATA_IDENTITY,
    capabilities: PROFILE_METADATA_CAPABILITIES,
    constraints: PROFILE_METADATA_CONSTRAINTS,
    context: PROFILE_METADATA_CONTEXT,
    workflow: PROFILE_METADATA_WORKFLOW,
    tool_usage: PROFILE_METADATA_TOOL_USAGE,
    output_format: PROFILE_METADATA_OUTPUT_FORMAT,
    examples: PROFILE_METADATA_EXAMPLES,
  },
};
