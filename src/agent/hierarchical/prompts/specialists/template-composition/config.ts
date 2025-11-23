/**
 * Template Composition Specialist Configuration
 *
 * Defines the complete prompt configuration for the Template Composition Specialist.
 * This specialist handles template selection, customization, and style application.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { AgentPromptConfig } from '../../types';
import {
  TEMPLATE_COMPOSITION_IDENTITY,
  TEMPLATE_COMPOSITION_CAPABILITIES,
  TEMPLATE_COMPOSITION_CONSTRAINTS,
  TEMPLATE_COMPOSITION_CONTEXT,
  TEMPLATE_COMPOSITION_WORKFLOW,
  TEMPLATE_COMPOSITION_TOOL_USAGE,
  TEMPLATE_COMPOSITION_OUTPUT_FORMAT,
  TEMPLATE_COMPOSITION_EXAMPLES,
} from './sections';

/**
 * Template Composition Specialist prompt configuration
 *
 * This configuration defines all sections of the Template Composition Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const TEMPLATE_COMPOSITION_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'template_composition_specialist',
  tier: 'specialist',
  title: 'Template Composition Specialist',
  purpose: 'Handle template selection, customization, and style application',
  sections: {
    identity: TEMPLATE_COMPOSITION_IDENTITY,
    capabilities: TEMPLATE_COMPOSITION_CAPABILITIES,
    constraints: TEMPLATE_COMPOSITION_CONSTRAINTS,
    context: TEMPLATE_COMPOSITION_CONTEXT,
    workflow: TEMPLATE_COMPOSITION_WORKFLOW,
    tool_usage: TEMPLATE_COMPOSITION_TOOL_USAGE,
    output_format: TEMPLATE_COMPOSITION_OUTPUT_FORMAT,
    examples: TEMPLATE_COMPOSITION_EXAMPLES,
  },
};
