/**
 * Application Coordinator Configuration
 *
 * Defines the complete configuration for the application coordinator agent prompt.
 * The application coordinator handles all job application and CV-related requests, delegating
 * to application domain specialists for job analysis, content tailoring, and CV assembly.
 *
 * Requirements: 6.2, 6.4, 11.2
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
 * Application coordinator agent configuration
 *
 * This configuration defines all sections of the application coordinator's system prompt.
 * Each section is composed from shared components, coordinator-specific components,
 * and coordinator-specific content.
 */
export const APPLICATION_COORDINATOR_CONFIG: AgentPromptConfig = {
  name: 'application_coordinator',
  tier: 'coordinator',
  title: 'Application Coordinator - Job application and CV orchestrator',
  purpose:
    'Orchestrate job application and CV operations by delegating to application domain specialists (JobAnalyst, ContentTailor, CvAssembler)',
  sections: {
    identity: APPLICATION_COORDINATOR_IDENTITY,
    capabilities: APPLICATION_COORDINATOR_CAPABILITIES,
    constraints: APPLICATION_COORDINATOR_CONSTRAINTS,
    domain_knowledge: APPLICATION_COORDINATOR_CONTEXT,
    workflow: APPLICATION_COORDINATOR_WORKFLOW,
    tool_usage: APPLICATION_COORDINATOR_TOOL_USAGE,
    output_format: APPLICATION_COORDINATOR_OUTPUT_FORMAT,
    examples: APPLICATION_COORDINATOR_EXAMPLES,
  },
};
