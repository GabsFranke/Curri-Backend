/**
 * TemplateEngineer Specialist Configuration
 *
 * Defines the complete prompt configuration for the TemplateEngineer Specialist.
 * This specialist is the EXECUTOR in the design domain, responsible for
 * implementing design changes using all HTML and CSS tools.
 */

import { AgentPromptConfig } from '../../../types';
import {
  TEMPLATE_ENGINEER_IDENTITY,
  TEMPLATE_ENGINEER_CAPABILITIES,
  TEMPLATE_ENGINEER_CONSTRAINTS,
  TEMPLATE_ENGINEER_CONTEXT,
  TEMPLATE_ENGINEER_WORKFLOW,
  TEMPLATE_ENGINEER_TOOL_USAGE,
  TEMPLATE_ENGINEER_OUTPUT_FORMAT,
  TEMPLATE_ENGINEER_EXAMPLES,
} from './sections';

/**
 * TemplateEngineer Specialist prompt configuration
 *
 * This configuration defines all sections of the TemplateEngineer Specialist's
 * system prompt, focused on implementing design changes.
 */
export const TEMPLATE_ENGINEER_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'template_engineer_specialist',
  tier: 'specialist',
  title: 'TemplateEngineer Specialist',
  purpose:
    'Implement design specifications using HTML and CSS tools with strict contract compliance',
  sections: {
    identity: TEMPLATE_ENGINEER_IDENTITY,
    capabilities: TEMPLATE_ENGINEER_CAPABILITIES,
    domain_knowledge: TEMPLATE_ENGINEER_CONTEXT,
    constraints: TEMPLATE_ENGINEER_CONSTRAINTS,
    workflow: TEMPLATE_ENGINEER_WORKFLOW,
    tool_usage: TEMPLATE_ENGINEER_TOOL_USAGE,
    output_format: TEMPLATE_ENGINEER_OUTPUT_FORMAT,
    examples: TEMPLATE_ENGINEER_EXAMPLES,
  },
};
