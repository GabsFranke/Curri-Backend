/**
 * DesignDirector Specialist Configuration
 *
 * Defines the complete prompt configuration for the DesignDirector Specialist.
 * This specialist is the PLANNER in the design domain, responsible for
 * analyzing design requirements and creating specifications for TemplateEngineer.
 */

import { AgentPromptConfig } from '../../../types';
import {
  DESIGN_DIRECTOR_IDENTITY,
  DESIGN_DIRECTOR_CAPABILITIES,
  DESIGN_DIRECTOR_CONSTRAINTS,
  DESIGN_DIRECTOR_CONTEXT,
  DESIGN_DIRECTOR_WORKFLOW,
  DESIGN_DIRECTOR_TOOL_USAGE,
  DESIGN_DIRECTOR_OUTPUT_FORMAT,
  DESIGN_DIRECTOR_EXAMPLES,
} from './sections';

/**
 * DesignDirector Specialist prompt configuration
 *
 * This configuration defines all sections of the DesignDirector Specialist's
 * system prompt, focused on design planning and specification creation.
 */
export const DESIGN_DIRECTOR_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'design_director_specialist',
  tier: 'specialist',
  title: 'DesignDirector Specialist',
  purpose:
    'Analyze design requirements and create structured specifications for template implementation',
  sections: {
    identity: DESIGN_DIRECTOR_IDENTITY,
    capabilities: DESIGN_DIRECTOR_CAPABILITIES,
    constraints: DESIGN_DIRECTOR_CONSTRAINTS,
    domain_knowledge: DESIGN_DIRECTOR_CONTEXT,
    workflow: DESIGN_DIRECTOR_WORKFLOW,
    tool_usage: DESIGN_DIRECTOR_TOOL_USAGE,
    output_format: DESIGN_DIRECTOR_OUTPUT_FORMAT,
    examples: DESIGN_DIRECTOR_EXAMPLES,
  },
};
