/**
 * LayoutEngineer Specialist Configuration
 *
 * Defines the complete prompt configuration for the LayoutEngineer Specialist.
 * This specialist focuses on HTML structure, Handlebars templating, and data binding
 * contracts (Contract 2, 3, 4) from the template designer system.
 *
 * Requirements: 4.1, 4.3, 10.1, 10.2, 10.3, 10.4, 10.5
 */

import { AgentPromptConfig } from '../../../types';
import {
  LAYOUT_ENGINEER_IDENTITY,
  LAYOUT_ENGINEER_CAPABILITIES,
  LAYOUT_ENGINEER_CONSTRAINTS,
  LAYOUT_ENGINEER_CONTEXT,
  LAYOUT_ENGINEER_WORKFLOW,
  LAYOUT_ENGINEER_TOOL_USAGE,
  LAYOUT_ENGINEER_OUTPUT_FORMAT,
  LAYOUT_ENGINEER_EXAMPLES,
} from './sections';

/**
 * LayoutEngineer Specialist prompt configuration
 *
 * This configuration defines all sections of the LayoutEngineer Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const LAYOUT_ENGINEER_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'layout_engineer_specialist',
  tier: 'specialist',
  title: 'LayoutEngineer Specialist',
  purpose:
    'Manage HTML template structure and Handlebars templating with strict adherence to data integration, deletability, and array pathing contracts',
  sections: {
    identity: LAYOUT_ENGINEER_IDENTITY,
    capabilities: LAYOUT_ENGINEER_CAPABILITIES,
    constraints: LAYOUT_ENGINEER_CONSTRAINTS,
    domain_knowledge: LAYOUT_ENGINEER_CONTEXT,
    workflow: LAYOUT_ENGINEER_WORKFLOW,
    tool_usage: LAYOUT_ENGINEER_TOOL_USAGE,
    output_format: LAYOUT_ENGINEER_OUTPUT_FORMAT,
    examples: LAYOUT_ENGINEER_EXAMPLES,
  },
};
