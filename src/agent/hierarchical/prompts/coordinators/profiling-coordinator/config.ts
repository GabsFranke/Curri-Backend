/**
 * Profiling Coordinator Configuration
 *
 * Defines the complete configuration for the profiling coordinator agent prompt.
 * The profiling coordinator handles all profile-related requests, delegating
 * to specialists for profile analysis, import, metadata management, and section editing.
 *
 * Requirements: 2.2, 5.2, 8.2
 */

import { AgentPromptConfig } from '../../types';
import {
  PROFILING_COORDINATOR_IDENTITY,
  PROFILING_COORDINATOR_CAPABILITIES,
  PROFILING_COORDINATOR_CONSTRAINTS,
  PROFILING_COORDINATOR_CONTEXT,
  PROFILING_COORDINATOR_WORKFLOW,
  PROFILING_COORDINATOR_TOOL_USAGE,
  PROFILING_COORDINATOR_OUTPUT_FORMAT,
  PROFILING_COORDINATOR_EXAMPLES,
} from './sections';

/**
 * Profiling coordinator agent configuration
 *
 * This configuration defines all sections of the profiling coordinator's system prompt.
 * Each section is composed from shared components, coordinator-specific components,
 * and profiling coordinator-specific content.
 */
export const PROFILING_COORDINATOR_CONFIG: AgentPromptConfig = {
  name: 'profiling_coordinator',
  tier: 'coordinator',
  title: 'Profiling Coordinator - Profile data orchestrator',
  purpose:
    'Orchestrate profile building, import, and management by delegating to profile specialists',
  sections: {
    identity: PROFILING_COORDINATOR_IDENTITY,
    capabilities: PROFILING_COORDINATOR_CAPABILITIES,
    constraints: PROFILING_COORDINATOR_CONSTRAINTS,
    domain_knowledge: PROFILING_COORDINATOR_CONTEXT,
    workflow: PROFILING_COORDINATOR_WORKFLOW,
    tool_usage: PROFILING_COORDINATOR_TOOL_USAGE,
    output_format: PROFILING_COORDINATOR_OUTPUT_FORMAT,
    examples: PROFILING_COORDINATOR_EXAMPLES,
  },
};
