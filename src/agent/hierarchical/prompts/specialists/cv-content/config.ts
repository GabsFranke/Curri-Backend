/**
 * CV Content Specialist Configuration
 *
 * Defines the complete prompt configuration for the CV Content Specialist.
 * This specialist generates tailored, compelling CV content optimized for
 * specific job opportunities.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { AgentPromptConfig } from '../../types';
import {
  CV_CONTENT_IDENTITY,
  CV_CONTENT_CAPABILITIES,
  CV_CONTENT_CONSTRAINTS,
  CV_CONTENT_CONTEXT,
  CV_CONTENT_WORKFLOW,
  CV_CONTENT_TOOL_USAGE,
  CV_CONTENT_OUTPUT_FORMAT,
  CV_CONTENT_EXAMPLES,
} from './sections';

/**
 * CV Content Specialist prompt configuration
 *
 * This configuration defines all sections of the CV Content Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const CV_CONTENT_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'cv_content_specialist',
  tier: 'specialist',
  title: 'CV Content Specialist',
  purpose: 'Generate tailored, compelling CV content optimized for specific job opportunities',
  sections: {
    identity: CV_CONTENT_IDENTITY,
    capabilities: CV_CONTENT_CAPABILITIES,
    constraints: CV_CONTENT_CONSTRAINTS,
    context: CV_CONTENT_CONTEXT,
    workflow: CV_CONTENT_WORKFLOW,
    tool_usage: CV_CONTENT_TOOL_USAGE,
    output_format: CV_CONTENT_OUTPUT_FORMAT,
    examples: CV_CONTENT_EXAMPLES,
  },
};
