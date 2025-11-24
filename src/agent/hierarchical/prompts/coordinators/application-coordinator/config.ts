/**
 * Document Coordinator Configuration
 *
 * Defines the complete configuration for the document coordinator agent prompt.
 * The document coordinator handles all CV/document-related requests, delegating
 * to specialists for content generation, review, metadata management, and template composition.
 *
 * Requirements: 2.2, 5.2, 8.2
 */

import { AgentPromptConfig } from '../../types';
import {
  APPLICATION_COORDINATOR_IDENTITY,
  APPLICATION_COORDINATOR_CAPABILITIES,
  APPLICATION_COORDINATOR_CONSTRAINTS,
  APPLICATION_COORDINATOR_CONTEXT,
  APPLICATION_COORDINATOR_WORKFLOW,
  APPLICATION_COORDINATOR_TOOL_USAGE,
  APPLICATION_COORDINATOR_OUTPUT_FORMAT,
  APPLICATION_COORDINATOR_EXAMPLES,
} from './sections';

/**
 * Document coordinator agent configuration
 *
 * This configuration defines all sections of the document coordinator's system prompt.
 * Each section is composed from shared components, coordinator-specific components,
 * coordinator-specific content.
 */
export const APPLICATION_COORDINATOR_CONFIG: AgentPromptConfig = {
  name: 'application_coordinator',
  tier: 'coordinator',
  title: 'Application Coordinator - CV orchestrator',
  purpose:
    'Orchestrate CV generation, review, and template management by delegating to document specialists',
  sections: {
    identity: APPLICATION_COORDINATOR_IDENTITY,
    capabilities: APPLICATION_COORDINATOR_CAPABILITIES,
    constraints: APPLICATION_COORDINATOR_CONSTRAINTS,
    context: APPLICATION_COORDINATOR_CONTEXT,
    workflow: APPLICATION_COORDINATOR_WORKFLOW,
    tool_usage: APPLICATION_COORDINATOR_TOOL_USAGE,
    output_format: APPLICATION_COORDINATOR_OUTPUT_FORMAT,
    examples: APPLICATION_COORDINATOR_EXAMPLES,
  },
};
