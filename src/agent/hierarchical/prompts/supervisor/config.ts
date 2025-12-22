/**
 * Supervisor Configuration
 *
 * Defines the complete configuration for the supervisor agent prompt.
 * The supervisor is the top-level orchestrator that understands user needs
 * and delegates to appropriate coordinators.
 *
 * Requirements: 2.1, 5.1, 8.2
 */

import { AgentPromptConfig } from '../types';
import {
  SUPERVISOR_IDENTITY,
  SUPERVISOR_CAPABILITIES,
  SUPERVISOR_CONSTRAINTS,
  SUPERVISOR_CONTEXT,
  SUPERVISOR_WORKFLOW,
  SUPERVISOR_TOOL_USAGE,
  SUPERVISOR_OUTPUT_FORMAT,
  SUPERVISOR_EXAMPLES,
} from './sections';

/**
 * Supervisor agent configuration
 *
 * This configuration defines all sections of the supervisor's system prompt.
 * Each section is composed from shared components and supervisor-specific content.
 */
export const SUPERVISOR_CONFIG: AgentPromptConfig = {
  name: 'supervisor',
  tier: 'supervisor',
  title: 'Supervisor - High-level orchestrator',
  purpose: 'Understand user needs and delegate to appropriate coordinators',
  sections: {
    identity: SUPERVISOR_IDENTITY,
    capabilities: SUPERVISOR_CAPABILITIES,
    constraints: SUPERVISOR_CONSTRAINTS,
    domain_knowledge: SUPERVISOR_CONTEXT,
    workflow: SUPERVISOR_WORKFLOW,
    tool_usage: SUPERVISOR_TOOL_USAGE,
    output_format: SUPERVISOR_OUTPUT_FORMAT,
    examples: SUPERVISOR_EXAMPLES,
  },
};
