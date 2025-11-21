/**
 * Utility for extracting tool calls from LLM responses
 * Handles multiple formats: standard tool_calls, functionCall, and nested/double-encoded formats
 */

import { BaseMessage } from '@langchain/core/messages';

export interface ExtractedToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

/**
 * Type guard for standard tool_calls format
 */
export function hasToolCalls(
  msg: BaseMessage,
): msg is BaseMessage & {
  tool_calls: Array<{
    id: string;
    name: string;
    args: Record<string, unknown>;
  }>;
} {
  return (
    'tool_calls' in msg &&
    Array.isArray((msg as { tool_calls?: unknown }).tool_calls) &&
    (msg as { tool_calls?: unknown[] }).tool_calls!.length > 0
  );
}

/**
 * Recursively extracts function calls from content array
 * Handles nested and double-encoded JSON formats (e.g., from GLM models)
 */
function extractFunctionCallsFromContent(
  content: unknown[],
): Array<{ name: string; args: Record<string, unknown> }> {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];

  for (const item of content) {
    if (typeof item === 'string') {
      // Handle double-encoded JSON strings
      const trimmed = item.trim();
      if (
        (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
        (trimmed.startsWith('{') && trimmed.endsWith('}'))
      ) {
        try {
          const parsed = JSON.parse(item);
          if (Array.isArray(parsed)) {
            calls.push(...extractFunctionCallsFromContent(parsed));
          } else if (parsed.functionCall && parsed.functionCall.name) {
            calls.push({
              name: parsed.functionCall.name,
              args: parsed.functionCall.args || {},
            });
          }
        } catch {
          // Not valid JSON, skip
        }
      }
    } else if (typeof item === 'object' && item !== null) {
      const contentItem = item as {
        type?: string;
        functionCall?: { name: string; args: Record<string, unknown> };
      };

      if (contentItem.functionCall && contentItem.functionCall.name) {
        calls.push({
          name: contentItem.functionCall.name,
          args: contentItem.functionCall.args || {},
        });
      }
    }
  }

  return calls;
}

/**
 * Extracts tool calls from a message in any supported format
 * Returns array of normalized tool calls with id, name, and args
 *
 * Supports:
 * - Standard tool_calls array format
 * - functionCall format (Google Gemini, GLM models)
 * - Nested/double-encoded JSON formats
 *
 * @param message - The message to extract tool calls from
 * @returns Array of extracted tool calls, or empty array if none found
 */
export function extractToolCalls(message: BaseMessage): ExtractedToolCall[] {
  // Check standard tool_calls format first
  if (hasToolCalls(message)) {
    return message.tool_calls;
  }

  // Check for functionCall format in content array
  if (Array.isArray(message.content)) {
    const functionCalls = extractFunctionCallsFromContent(message.content);

    if (functionCalls.length > 0) {
      return functionCalls.map((call, index) => ({
        id: `functionCall_${index}_${Date.now()}`,
        name: call.name,
        args: call.args,
      }));
    }
  }

  return [];
}

/**
 * Checks if a message contains any tool calls
 * @param message - The message to check
 * @returns true if message contains tool calls in any format
 */
export function hasAnyToolCalls(message: BaseMessage): boolean {
  return extractToolCalls(message).length > 0;
}
