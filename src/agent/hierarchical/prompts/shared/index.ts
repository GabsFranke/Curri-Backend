/**
 * Shared Components Index
 *
 * Exports all shared prompt components for easy importing throughout
 * the prompt system.
 */

export { CURRI_IDENTITY, UNIFIED_VOICE } from './identity';
export { SHARED_CONSTRAINTS } from './constraints';
export { CONVERSATIONAL_OUTPUT } from './output-format';
export { DOMAIN_KNOWLEDGE } from './domain-knowledge';
export { PROFILE_DOMAIN } from '../coordinators/shared/profile-domain';
export { APPLICATION_DOMAIN_KNOWLEDGE } from '../coordinators/shared/application-domain';
export { DESIGN_DOMAIN_KNOWLEDGE } from '../coordinators/shared/design-domain';
export {
  COORDINATOR_TOOL_USAGE_HEADER,
  COORDINATOR_TODO_WRITE_USAGE,
  COORDINATOR_TODO_READ_USAGE,
  COORDINATOR_ROUTE_TO_USAGE,
  COORDINATOR_DELEGATE_SEQUENCE_USAGE,
  COORDINATOR_MULTI_TURN_PATTERN,
  COORDINATOR_BEST_PRACTICES,
} from '../coordinators/shared/tool-usage';
