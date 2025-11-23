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
  DOCUMENT_COORDINATOR_IDENTITY,
  DOCUMENT_COORDINATOR_CAPABILITIES,
  DOCUMENT_COORDINATOR_CONSTRAINTS,
  DOCUMENT_COORDINATOR_CONTEXT,
  DOCUMENT_COORDINATOR_WORKFLOW,
  DOCUMENT_COORDINATOR_TOOL_USAGE,
  DOCUMENT_COORDINATOR_OUTPUT_FORMAT,
  DOCUMENT_COORDINATOR_EXAMPLES,
} from './sections';

/**
 * Document coordinator agent configuration
 *
 * This configuration defines all sections of the document coordinator's system prompt.
 * Each section is composed from shared components, coordinator-specific components,
 * and document coordinator-specific content.
 */
export const DOCUMENT_COORDINATOR_CONFIG: AgentPromptConfig = {
  name: 'document_coordinator',
  tier: 'coordinator',
  title: 'Document Coordinator - CV and document orchestrator',
  purpose:
    'Orchestrate CV generation, review, and template management by delegating to document specialists',
  sections: {
    identity: DOCUMENT_COORDINATOR_IDENTITY,
    capabilities: DOCUMENT_COORDINATOR_CAPABILITIES,
    constraints: DOCUMENT_COORDINATOR_CONSTRAINTS,
    context: DOCUMENT_COORDINATOR_CONTEXT,
    workflow: DOCUMENT_COORDINATOR_WORKFLOW,
    tool_usage: DOCUMENT_COORDINATOR_TOOL_USAGE,
    output_format: DOCUMENT_COORDINATOR_OUTPUT_FORMAT,
    examples: DOCUMENT_COORDINATOR_EXAMPLES,
  },
};
