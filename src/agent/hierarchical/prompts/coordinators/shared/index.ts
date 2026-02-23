/**
 * Coordinator Shared Components
 *
 * Exports all shared components used by coordinator agents.
 * These components define common workflow patterns, capabilities,
 * and tool usage for all coordinators.
 */

export { COORDINATOR_WORKFLOW } from './workflow';
export { COORDINATOR_CAPABILITIES } from './capabilities';
export {
  COORDINATOR_TOOL_USAGE_HEADER,
  COORDINATOR_TODO_WRITE_USAGE,
  COORDINATOR_TODO_READ_USAGE,
  COORDINATOR_ROUTE_TO_USAGE,
  COORDINATOR_DELEGATE_SEQUENCE_USAGE,
  COORDINATOR_MULTI_TURN_PATTERN,
  COORDINATOR_BEST_PRACTICES,
} from './tool-usage';
