/**
 * JobAnalyst Specialist Configuration
 *
 * Defines the complete prompt configuration for the JobAnalyst Specialist.
 * This specialist focuses on analyzing job descriptions, extracting ATS keywords,
 * and creating strategic tailoring plans for CV optimization.
 *
 * Requirements: 3.1, 3.4, 10.1, 10.2, 10.3, 10.4, 10.5
 */

import { AgentPromptConfig } from '../../../types';
import {
  JOB_ANALYST_IDENTITY,
  JOB_ANALYST_CAPABILITIES,
  JOB_ANALYST_CONSTRAINTS,
  JOB_ANALYST_CONTEXT,
  JOB_ANALYST_WORKFLOW,
  JOB_ANALYST_TOOL_USAGE,
  JOB_ANALYST_OUTPUT_FORMAT,
  JOB_ANALYST_EXAMPLES,
} from './sections';

/**
 * JobAnalyst Specialist prompt configuration
 *
 * This configuration defines all sections of the JobAnalyst Specialist's
 * system prompt, composed from agent-specific components focused on
 * job analysis and ATS optimization.
 */
export const JOB_ANALYST_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'job_analyst_specialist',
  tier: 'specialist',
  title: 'JobAnalyst Specialist',
  purpose:
    'Analyze job descriptions to extract requirements, identify ATS keywords, and create strategic tailoring plans',
  sections: {
    identity: JOB_ANALYST_IDENTITY,
    capabilities: JOB_ANALYST_CAPABILITIES,
    constraints: JOB_ANALYST_CONSTRAINTS,
    domain_knowledge: JOB_ANALYST_CONTEXT,
    workflow: JOB_ANALYST_WORKFLOW,
    tool_usage: JOB_ANALYST_TOOL_USAGE,
    output_format: JOB_ANALYST_OUTPUT_FORMAT,
    examples: JOB_ANALYST_EXAMPLES,
  },
};
