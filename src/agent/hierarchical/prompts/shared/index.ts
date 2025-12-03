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

// Re-export existing shared components for convenience
export { TODO_MANAGEMENT_INSTRUCTIONS } from './todo-management.constant';
export { TOOL_ROUTING_INSTRUCTIONS } from './tool-routing-instructions.constant';
export { USER_FACING_MESSAGE_INSTRUCTIONS } from './user-facing-messages.constant';
