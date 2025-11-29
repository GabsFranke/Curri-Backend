/**
 * CvAssembler Specialist Configuration
 *
 * Defines the complete prompt configuration for the CvAssembler Specialist.
 * This specialist focuses on creating and managing CV records, handling template
 * linking, and assembling CV sections.
 *
 * Requirements: 3.3, 3.6, 10.1, 10.2, 10.3, 10.4, 10.5
 */

import { AgentPromptConfig } from '../../../types';
import {
  CV_ASSEMBLER_IDENTITY,
  CV_ASSEMBLER_CAPABILITIES,
  CV_ASSEMBLER_CONSTRAINTS,
  CV_ASSEMBLER_CONTEXT,
  CV_ASSEMBLER_WORKFLOW,
  CV_ASSEMBLER_TOOL_USAGE,
  CV_ASSEMBLER_OUTPUT_FORMAT,
  CV_ASSEMBLER_EXAMPLES,
} from './sections';

/**
 * CvAssembler Specialist prompt configuration
 *
 * This configuration defines all sections of the CvAssembler Specialist's
 * system prompt, composed from agent-specific components focused on
 * CV creation, management, and assembly.
 */
export const CV_ASSEMBLER_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'cv_assembler_specialist',
  tier: 'specialist',
  title: 'CvAssembler Specialist',
  purpose:
    'Create and manage CV records, handle template linking, and assemble CV sections',
  sections: {
    identity: CV_ASSEMBLER_IDENTITY,
    capabilities: CV_ASSEMBLER_CAPABILITIES,
    constraints: CV_ASSEMBLER_CONSTRAINTS,
    domain_knowledge: CV_ASSEMBLER_CONTEXT,
    workflow: CV_ASSEMBLER_WORKFLOW,
    tool_usage: CV_ASSEMBLER_TOOL_USAGE,
    output_format: CV_ASSEMBLER_OUTPUT_FORMAT,
    examples: CV_ASSEMBLER_EXAMPLES,
  },
};
