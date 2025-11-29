/**
 * ContentTailor Specialist Configuration
 *
 * Defines the complete prompt configuration for the ContentTailor Specialist.
 * This specialist focuses on creating compelling, job-specific CV content using
 * human-centric storytelling and achievement framing.
 *
 * Requirements: 3.2, 3.5, 10.1, 10.2, 10.3, 10.4, 10.5
 */

import { AgentPromptConfig } from '../../../types';
import {
  CONTENT_TAILOR_IDENTITY,
  CONTENT_TAILOR_CAPABILITIES,
  CONTENT_TAILOR_CONSTRAINTS,
  CONTENT_TAILOR_CONTEXT,
  CONTENT_TAILOR_WORKFLOW,
  CONTENT_TAILOR_TOOL_USAGE,
  CONTENT_TAILOR_OUTPUT_FORMAT,
  CONTENT_TAILOR_EXAMPLES,
} from './sections';

/**
 * ContentTailor Specialist prompt configuration
 *
 * This configuration defines all sections of the ContentTailor Specialist's
 * system prompt, composed from agent-specific components focused on
 * content creation and optimization.
 */
export const CONTENT_TAILOR_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'content_tailor_specialist',
  tier: 'specialist',
  title: 'ContentTailor Specialist',
  purpose:
    'Transform profile data into compelling, job-specific CV content using storytelling and achievement framing',
  sections: {
    identity: CONTENT_TAILOR_IDENTITY,
    capabilities: CONTENT_TAILOR_CAPABILITIES,
    constraints: CONTENT_TAILOR_CONSTRAINTS,
    domain_knowledge: CONTENT_TAILOR_CONTEXT,
    workflow: CONTENT_TAILOR_WORKFLOW,
    tool_usage: CONTENT_TAILOR_TOOL_USAGE,
    output_format: CONTENT_TAILOR_OUTPUT_FORMAT,
    examples: CONTENT_TAILOR_EXAMPLES,
  },
};
