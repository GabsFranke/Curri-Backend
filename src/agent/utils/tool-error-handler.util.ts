/**
 * Utility for detecting and handling malformed tool names with actionable error messages.
 *
 * This utility provides centralized error detection and messaging for tool execution failures,
 * particularly when agents make malformed tool calls (e.g., XML syntax, JSON syntax, or
 * excessively long names).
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

export interface ToolErrorResult {
  /** Whether the tool name is malformed */
  isMalformed: boolean;
  /** Sanitized tool name for logging (replaces malformed content with descriptive label) */
  sanitizedName: string;
  /** Detailed, actionable error message for the agent */
  errorMessage: string;
}

/**
 * Detects malformed tool names and generates actionable error messages.
 *
 * Checks for common malformation patterns:
 * - XML/HTML syntax (< > </ />)
 * - JSON syntax ({ } [ ])
 * - Excessively long names (> 100 characters)
 *
 * @param toolName - The tool name to validate
 * @returns ToolErrorResult with detection status, sanitized name, and error message
 *
 * @example
 * ```typescript
 * const result = detectMalformedToolName('data</arg_key><arg_value>{...}');
 * if (result.isMalformed) {
 *   console.log(result.sanitizedName); // '[MALFORMED_XML_SYNTAX]'
 *   console.log(result.errorMessage);  // Detailed guidance for the agent
 * }
 * ```
 */
export function detectMalformedToolName(toolName: string): ToolErrorResult {
  // A tool call that could not run as sent, recovered by normalizeToolCalls
  // or renamed in history by repairToolCallHistory
  if (toolName === MALFORMED_TOOL_CALL_NAME) {
    return {
      isMalformed: true,
      sanitizedName: MALFORMED_TOOL_CALL_NAME,
      errorMessage:
        'Tool call failed: Your tool call was malformed, so it did not run. Either it was written as text in your reply instead of being made through function calling, or its tool name or arguments were not valid.\n\n' +
        'What you sent is in the arguments of this call.\n\n' +
        '✅ Correct format: Call the tool through function calling, with a valid tool name and its arguments as a JSON object.\n\n' +
        'Please make the tool call again.',
    };
  }

  // Check for XML-like patterns
  if (
    toolName.includes('<') ||
    toolName.includes('>') ||
    toolName.includes('</') ||
    toolName.includes('/>')
  ) {
    return {
      isMalformed: true,
      sanitizedName: '[MALFORMED_XML_SYNTAX]',
      errorMessage:
        'Tool call failed: The tool name contains XML/HTML syntax which is not supported.\n\n' +
        '❌ Invalid format detected: XML tags like <tag>, </tag>, or <tag/> are not allowed in tool names.\n\n' +
        '✅ Correct format: Tool names must be simple strings (e.g., "create_cv", "update_profile", "route_to").\n\n' +
        'Please review your tool call and use the correct tool name format.',
    };
  }

  // Check for excessively long tool names (likely malformed)
  if (toolName.length > 100) {
    return {
      isMalformed: true,
      sanitizedName: `[MALFORMED_LONG_NAME:${toolName.substring(0, 50)}...]`,
      errorMessage:
        `Tool call failed: The tool name is excessively long (${toolName.length} characters).\n\n` +
        '❌ Invalid format: Tool names should be concise identifiers.\n\n' +
        '✅ Correct format: Use simple tool names like "create_cv", "update_profile", "route_to", etc.\n\n' +
        `Received (truncated): "${toolName.substring(0, 100)}..."\n\n` +
        'Please review your tool call and use the correct tool name.',
    };
  }

  // Check for JSON-like patterns
  if (
    toolName.includes('{') ||
    toolName.includes('}') ||
    toolName.includes('[') ||
    toolName.includes(']')
  ) {
    return {
      isMalformed: true,
      sanitizedName: '[MALFORMED_JSON_SYNTAX]',
      errorMessage:
        'Tool call failed: The tool name contains JSON syntax which is not supported.\n\n' +
        '❌ Invalid format: Tool names cannot contain JSON objects or arrays.\n\n' +
        '✅ Correct format: Tool names must be simple strings (e.g., "create_cv", "update_profile", "route_to").\n\n' +
        'The tool arguments should be passed separately, not embedded in the tool name.\n\n' +
        'Please review your tool call and use the correct format.',
    };
  }

  // Tool name is valid
  return {
    isMalformed: false,
    sanitizedName: toolName,
    errorMessage: `Tool "${toolName}" not found`,
  };
}

/**
 * Creates a standardized "tool not found" error message.
 *
 * Automatically detects malformed tool names and provides actionable guidance.
 * Use this function whenever a tool lookup fails to ensure consistent error messaging.
 *
 * @param toolName - The tool name that was not found
 * @returns Object with sanitized name and error message
 *
 * @example
 * ```typescript
 * const tool = tools.find(t => t.name === toolCall.name);
 * if (!tool) {
 *   const { sanitizedName, errorMessage } = createToolNotFoundError(toolCall.name);
 *   return new ToolMessage({
 *     content: `Error: ${errorMessage}`,
 *     name: sanitizedName,
 *     tool_call_id: toolCall.id,
 *   });
 * }
 * ```
 */
export function createToolNotFoundError(toolName: string): {
  sanitizedName: string;
  errorMessage: string;
} {
  const result = detectMalformedToolName(toolName);
  return {
    sanitizedName: result.sanitizedName,
    errorMessage: result.errorMessage,
  };
}
