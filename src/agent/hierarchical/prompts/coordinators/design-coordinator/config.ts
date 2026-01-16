/**
 * Design Coordinator Configuration
 *
 * Defines the complete configuration for the design coordinator agent prompt.
 * The design coordinator handles all template design and styling requests, delegating
 * to specialists for HTML structure (Layout Engineer) and CSS styling (Style Stylist).
 *
 * Requirements: 6.3, 6.4, 6.5
 */

import { AgentPromptConfig } from '../../types';
import {
  DESIGN_COORDINATOR_IDENTITY,
  DESIGN_COORDINATOR_CAPABILITIES,
  DESIGN_COORDINATOR_CONSTRAINTS,
  DESIGN_COORDINATOR_CONTEXT,
  DESIGN_COORDINATOR_WORKFLOW,
  DESIGN_COORDINATOR_TOOL_USAGE,
  DESIGN_COORDINATOR_OUTPUT_FORMAT,
  DESIGN_COORDINATOR_EXAMPLES,
} from './sections';

/**
 * Design coordinator agent configuration
 *
 * This configuration defines all sections of the design coordinator's system prompt.
 * Each section is composed from shared components, coordinator-specific components,
 * and design coordinator-specific content.
 */
export const DESIGN_COORDINATOR_CONFIG: AgentPromptConfig = {
  name: 'design_coordinator',
  tier: 'coordinator',
  title: 'Design Coordinator - Template design orchestrator',
  purpose:
    'Orchestrate template design and styling by delegating to Layout Engineer and Style Stylist specialists',
  sections: {
    identity: DESIGN_COORDINATOR_IDENTITY,
    capabilities: DESIGN_COORDINATOR_CAPABILITIES,
    constraints: DESIGN_COORDINATOR_CONSTRAINTS,
    domain_knowledge: DESIGN_COORDINATOR_CONTEXT,
    workflow: DESIGN_COORDINATOR_WORKFLOW,
    tool_usage: DESIGN_COORDINATOR_TOOL_USAGE,
    output_format: DESIGN_COORDINATOR_OUTPUT_FORMAT,
    examples: DESIGN_COORDINATOR_EXAMPLES,
  },
};
