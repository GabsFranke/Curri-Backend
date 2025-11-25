import { StructuredToolInterface } from '@langchain/core/tools';
import { AgentState } from '../../../types/agent-state';
import { extractToolCalls } from '../../utils/extract-tool-calls.util';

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

    // Extract tool calls using shared utility
    const toolCalls = extractToolCalls(lastMessage);

    if (!lastMessage || toolCalls.length === 0) {
      return { messages: [] };
    }

    let mergedArtifacts: Record<string, unknown> = {};
    let mergedSharedContext: Record<string, unknown> = {};
    let routingUpdate: { next_agent?: string; reasoning?: string } | null =
      null;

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

          // Extract artifacts and shared context from tool response if present
          let contentStr: string;
          if (typeof result === 'string') {
            contentStr = result;
            try {
              const parsed: unknown = JSON.parse(result);
              if (parsed && typeof parsed === 'object') {
                // Check for shared_artifacts
                if (
                  'shared_artifacts' in parsed &&
                  parsed.shared_artifacts &&
                  typeof parsed.shared_artifacts === 'object'
                ) {
                  mergedArtifacts = {
                    ...mergedArtifacts,
                    ...(parsed.shared_artifacts as Record<string, unknown>),
                  };
                }

                // Check for shared_context (for agent-to-agent data passing)
                if (
                  'shared_context' in parsed &&
                  parsed.shared_context &&
                  typeof parsed.shared_context === 'object'
                ) {
                  const newContext = parsed.shared_context as Record<
                    string,
                    unknown
                  >;

                  // Deep merge extracted_facts arrays
                  if (
                    'extracted_facts' in newContext &&
                    Array.isArray(newContext.extracted_facts)
                  ) {
                    const existingFacts = Array.isArray(
                      mergedSharedContext.extracted_facts,
                    )
                      ? mergedSharedContext.extracted_facts
                      : [];
                    mergedSharedContext = {
                      ...mergedSharedContext,
                      ...newContext,
                      extracted_facts: [
                        ...existingFacts,
                        ...newContext.extracted_facts,
                      ],
                    };
                  } else {
                    mergedSharedContext = {
                      ...mergedSharedContext,
                      ...newContext,
                    };
                  }
                }

                // Check for routing information from route_to tool
                if (toolCall.name === 'route_to' && 'next_agent' in parsed) {
                  routingUpdate = {
                    next_agent:
                      typeof parsed.next_agent === 'string'
                        ? parsed.next_agent
                        : undefined,
                    reasoning:
                      'reasoning' in parsed &&
                      typeof parsed.reasoning === 'string'
                        ? parsed.reasoning
                        : undefined,
                  };
                }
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

    // Build result object
    const result: {
      messages: unknown[];
      shared_artifacts?: Record<string, unknown>;
      shared_context?: Record<string, unknown>;
      routing?: { next_agent?: string; reasoning?: string };
    } = {
      messages: toolMessages,
    };

    // Only include shared_artifacts if any were found
    if (Object.keys(mergedArtifacts).length > 0) {
      result.shared_artifacts = mergedArtifacts;
    }

    // Only include shared_context if any were found
    if (Object.keys(mergedSharedContext).length > 0) {
      result.shared_context = mergedSharedContext;
    }

    // Update routing state if route_to was called
    // Preserve existing routing fields (active_agent, active_specialist)
    if (routingUpdate) {
      result.routing = routingUpdate;
    }

    return result;
  };
}
