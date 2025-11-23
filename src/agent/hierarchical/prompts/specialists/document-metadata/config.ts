/**
 * Document Metadata Specialist Configuration
 *
 * Defines the complete prompt configuration for the Document Metadata Specialist.
 * This specialist manages CV metadata, titles, descriptions, and document properties.
 *
 * Requirements: 2.3, 5.3, 8.2
 */

import { AgentPromptConfig } from '../../types';
import {
  DOCUMENT_METADATA_IDENTITY,
  DOCUMENT_METADATA_CAPABILITIES,
  DOCUMENT_METADATA_CONSTRAINTS,
  DOCUMENT_METADATA_CONTEXT,
  DOCUMENT_METADATA_WORKFLOW,
  DOCUMENT_METADATA_TOOL_USAGE,
  DOCUMENT_METADATA_OUTPUT_FORMAT,
  DOCUMENT_METADATA_EXAMPLES,
} from './sections';

/**
 * Document Metadata Specialist prompt configuration
 *
 * This configuration defines all sections of the Document Metadata Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const DOCUMENT_METADATA_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'document_metadata_specialist',
  tier: 'specialist',
  title: 'Document Metadata Specialist',
  purpose: 'Manage CV metadata, titles, descriptions, and document properties',
  sections: {
    identity: DOCUMENT_METADATA_IDENTITY,
    capabilities: DOCUMENT_METADATA_CAPABILITIES,
    constraints: DOCUMENT_METADATA_CONSTRAINTS,
    context: DOCUMENT_METADATA_CONTEXT,
    workflow: DOCUMENT_METADATA_WORKFLOW,
    tool_usage: DOCUMENT_METADATA_TOOL_USAGE,
    output_format: DOCUMENT_METADATA_OUTPUT_FORMAT,
    examples: DOCUMENT_METADATA_EXAMPLES,
  },
};
