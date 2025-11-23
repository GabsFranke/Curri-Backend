/**
 * CV Review Specialist Configuration
 *
 * Defines the complete prompt configuration for the CV Review Specialist.
 * This specialist reviews CV content for quality, consistency, and optimization.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { AgentPromptConfig } from '../../types';
import {
  CV_REVIEW_IDENTITY,
  CV_REVIEW_CAPABILITIES,
  CV_REVIEW_CONSTRAINTS,
  CV_REVIEW_CONTEXT,
  CV_REVIEW_WORKFLOW,
  CV_REVIEW_TOOL_USAGE,
  CV_REVIEW_OUTPUT_FORMAT,
  CV_REVIEW_EXAMPLES,
} from './sections';

/**
 * CV Review Specialist prompt configuration
 *
 * This configuration defines all sections of the CV Review Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const CV_REVIEW_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'cv_review_specialist',
  tier: 'specialist',
  title: 'CV Review Specialist',
  purpose: 'Review CV content for quality, consistency, and optimization',
  sections: {
    identity: CV_REVIEW_IDENTITY,
    capabilities: CV_REVIEW_CAPABILITIES,
    constraints: CV_REVIEW_CONSTRAINTS,
    context: CV_REVIEW_CONTEXT,
    workflow: CV_REVIEW_WORKFLOW,
    tool_usage: CV_REVIEW_TOOL_USAGE,
    output_format: CV_REVIEW_OUTPUT_FORMAT,
    examples: CV_REVIEW_EXAMPLES,
  },
};
