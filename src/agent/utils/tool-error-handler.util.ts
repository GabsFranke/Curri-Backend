/**
 * Tool name rules shared by tool call detection and recovery: which names a
 * provider accepts, and the name given to a call that could not run as written.
 */

/**
 * Name given to a tool call that could not be sent or run as written: a name
 * the provider would reject, or a call the model wrote as text in its reply.
 */
export const MALFORMED_TOOL_CALL_NAME = 'malformed_tool_call';

/**
 * Bedrock's ToolUseBlock name constraint (1-64 characters of [a-zA-Z0-9_-]).
 * A history holding a tool call whose name breaks it fails the whole request.
 */
const VALID_TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/;

export function isValidToolName(toolName: string): boolean {
  return VALID_TOOL_NAME.test(toolName);
}
