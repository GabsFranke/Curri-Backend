/**
 * FactExtractor Specialist Configuration
 *
 * Defines the complete prompt configuration for the FactExtractor Specialist.
 * This specialist extracts structured facts (metadata) from narrative text.
 *
 * Requirements: 2.2, 2.5, 10.1, 10.2, 10.3, 10.4, 10.5
 */

import { AgentPromptConfig } from '../../../types';
import {
  FACT_EXTRACTOR_IDENTITY,
  FACT_EXTRACTOR_CAPABILITIES,
  FACT_EXTRACTOR_CONSTRAINTS,
  FACT_EXTRACTOR_CONTEXT,
  FACT_EXTRACTOR_WORKFLOW,
  FACT_EXTRACTOR_TOOL_USAGE,
  FACT_EXTRACTOR_OUTPUT_FORMAT,
  FACT_EXTRACTOR_EXAMPLES,
} from './sections';

/**
 * FactExtractor Specialist prompt configuration
 *
 * This configuration defines all sections of the FactExtractor Specialist's
 * system prompt, composed from shared, tier-specific, and agent-specific
 * components.
 */
export const FACT_EXTRACTOR_SPECIALIST_CONFIG: AgentPromptConfig = {
  name: 'fact_extractor_specialist',
  tier: 'specialist',
  title: 'FactExtractor Specialist',
  purpose:
    'Extract structured facts (metadata) from narrative text and organize them for profile sections',
  sections: {
    identity: FACT_EXTRACTOR_IDENTITY,
    capabilities: FACT_EXTRACTOR_CAPABILITIES,
    constraints: FACT_EXTRACTOR_CONSTRAINTS,
    domain_knowledge: FACT_EXTRACTOR_CONTEXT,
    workflow: FACT_EXTRACTOR_WORKFLOW,
    tool_usage: FACT_EXTRACTOR_TOOL_USAGE,
    output_format: FACT_EXTRACTOR_OUTPUT_FORMAT,
    examples: FACT_EXTRACTOR_EXAMPLES,
  },
};
