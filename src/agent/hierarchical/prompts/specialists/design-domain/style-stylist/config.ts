/**
 * StyleStylist Specialist Configuration
 *
 * Defines the complete prompt configuration for the StyleStylist Specialist.
 * This specialist focuses on CSS theming, design systems, and style variables
 * (Contract 1) from the template designer system.
 *
 * Requirements: 4.2, 4.4, 10.1, 10.2, 10.3, 10.4, 10.5
 */

import { AgentPromptConfig } from '../../../types';
import {
  STYLE_STYLIST_IDENTITY,
  STYLE_STYLIST_CAPABILITIES,
  STYLE_STYLIST_CONSTRAINTS,
  STYLE_STYLIST_CONTEXT,
  STYLE_STYLIST_WORKFLOW,
  STYLE_STYLIST_TOOL_USAGE,
  STYLE_STYLIST_OUTPUT_FORMAT,
  STYLE_STYLIST_EXAMPLES,
} from './sections';

/**
 * StyleStylist Specialist prompt configuration
 *
 * This configuration defines all sections of the StyleStylist Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const STYLE_STYLIST_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'style_stylist_specialist',
  tier: 'specialist',
  title: 'StyleStylist Specialist',
  purpose:
    'Manage CSS styling and theming with strict adherence to the theming contract, using only CSS variables and user-friendly naming',
  sections: {
    identity: STYLE_STYLIST_IDENTITY,
    capabilities: STYLE_STYLIST_CAPABILITIES,
    constraints: STYLE_STYLIST_CONSTRAINTS,
    domain_knowledge: STYLE_STYLIST_CONTEXT,
    workflow: STYLE_STYLIST_WORKFLOW,
    tool_usage: STYLE_STYLIST_TOOL_USAGE,
    output_format: STYLE_STYLIST_OUTPUT_FORMAT,
    examples: STYLE_STYLIST_EXAMPLES,
  },
};
