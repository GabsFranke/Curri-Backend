import { BaseMessage } from '@langchain/core/messages';
import { StructuredToolInterface } from '@langchain/core/tools';
import { AgentState } from '../../../types/agent-state';

/**
 * Creates a standardized tool node for specialist agents.
 * Handles both standard tool_calls format and functionCall format (including nested/double-encoded).
 *
 * @param tools - Array of tools available to the specialist
 * @returns Tool node function that executes tools and returns tool messages
 */
export function createToolNode(tools: StructuredToolInterface[]) {
  return async (state: AgentState) => {
    const lastMessage = state.messages[state.messages.length - 1];

    // Type guard for tool_calls
    const hasToolCalls = (
      msg: BaseMessage,
    ): msg is BaseMessage & {
      tool_calls: Array<{
        id: string;
        name: string;
        args: Record<string, unknown>;
      }>;
    } => {
      return (
        'tool_calls' in msg &&
        Array.isArray((msg as { tool_calls?: unknown }).tool_calls)
      );
    };

    // Extract tool calls from either tool_calls array or functionCall format
    let toolCalls: Array<{
      id: string;
      name: string;
      args: Record<string, unknown>;
    }> = [];

    if (hasToolCalls(lastMessage) && lastMessage.tool_calls?.length > 0) {
      toolCalls = lastMessage.tool_calls;
    } else if (Array.isArray(lastMessage.content)) {
      // Handle functionCall format (e.g., from GLM models)
      // This can be nested/double-encoded, so we need to recursively extract
      const extractFunctionCalls = (
        content: unknown[],
      ): Array<{ name: string; args: Record<string, unknown> }> => {
        const calls: Array<{ name: string; args: Record<string, unknown> }> =
          [];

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
                  calls.push(...extractFunctionCalls(parsed));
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
      };

      const functionCalls = extractFunctionCalls(lastMessage.content);

      if (functionCalls.length > 0) {
        toolCalls = functionCalls.map((call, index) => ({
          id: `functionCall_${index}_${Date.now()}`,
          name: call.name,
          args: call.args,
        }));
      }
    }

    if (!lastMessage || toolCalls.length === 0) {
      return { messages: [] };
    }

    let mergedArtifacts: Record<string, unknown> = {};

    const toolMessages = await Promise.all(
      toolCalls.map(async (toolCall) => {
        const tool = tools.find((t) => t.name === toolCall.name);
        if (!tool) {
          return {
            role: 'tool',
            content: `Error: Tool ${toolCall.name} not found`,
            name: toolCall.name,
            tool_call_id: toolCall.id,
          };
        }

        try {
          const result: unknown = await tool.invoke(toolCall.args, {
            configurable: { state, context: state.context },
          });

          // Extract artifacts from tool response if present
          let contentStr: string;
          if (typeof result === 'string') {
            contentStr = result;
            try {
              const parsed: unknown = JSON.parse(result);
              if (
                parsed &&
                typeof parsed === 'object' &&
                'shared_artifacts' in parsed &&
                parsed.shared_artifacts &&
                typeof parsed.shared_artifacts === 'object'
              ) {
                mergedArtifacts = {
                  ...mergedArtifacts,
                  ...(parsed.shared_artifacts as Record<string, unknown>),
                };
              }
            } catch {
              // Not JSON or no artifacts, use as-is
            }
          } else {
            contentStr = JSON.stringify(result);
          }

          return {
            role: 'tool',
            content: contentStr,
            name: toolCall.name,
            tool_call_id: toolCall.id,
          };
        } catch (error) {
          // Enhanced error handling with actionable guidance
          let errorMessage =
            error instanceof Error ? error.message : String(error);

          // Detect Zod validation errors and provide specific guidance
          if (errorMessage.includes('Expected string, received number')) {
            const fieldMatch = errorMessage.match(/at (\w+)/);
            const field = fieldMatch ? fieldMatch[1] : 'unknown field';
            errorMessage = `Validation Error: The field "${field}" must be a STRING, not a number. You provided a number but the schema requires a string. Please convert the value to a string (e.g., "123" instead of 123) and try again.`;
          } else if (
            errorMessage.includes('Expected') &&
            errorMessage.includes('received')
          ) {
            errorMessage = `Validation Error: ${errorMessage}. Please check the data types of your input parameters and ensure they match the expected schema.`;
          }

          return {
            role: 'tool',
            content: `Error: ${errorMessage}`,
            name: toolCall.name,
            tool_call_id: toolCall.id,
          };
        }
      }),
    );

    // Return messages and any extracted artifacts
    const result: {
      messages: unknown[];
      shared_artifacts?: Record<string, unknown>;
    } = {
      messages: toolMessages,
    };

    // Only include shared_artifacts if any were found
    if (Object.keys(mergedArtifacts).length > 0) {
      result.shared_artifacts = mergedArtifacts;
    }

    return result;
  };
}
