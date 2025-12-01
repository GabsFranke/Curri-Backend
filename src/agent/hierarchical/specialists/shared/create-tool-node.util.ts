import { StructuredToolInterface } from '@langchain/core/tools';
import { AgentState } from '../../../types/agent-state';
import { extractToolCalls } from '../../utils/extract-tool-calls.util';

/**
 * Creates a standardized tool node for specialist agents.
 * Handles both standard tool_calls format and functionCall format (including nested/double-encoded).
 *
 * Implements deferred routing pattern:
 * - When agent calls tools in parallel with route_to, executes non-routing tools first
 * - Only routes if all tools succeed
 * - On error, cancels routing and returns errors to agent for retry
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

    // Separate routing calls from regular tool calls
    const routingCalls = toolCalls.filter((tc) => tc.name === 'route_to');
    const regularCalls = toolCalls.filter((tc) => tc.name !== 'route_to');

    // Case 1: Mixed parallel calls (regular + routing)
    // Execute regular tools first, defer routing until success
    if (routingCalls.length > 0 && regularCalls.length > 0) {
      console.log(
        `[Tool Node] Parallel routing detected: ${regularCalls.length} regular tool(s) + ${routingCalls.length} routing call(s)`,
      );
      console.log(
        `[Tool Node] Deferring routing until after tool execution: ${regularCalls.map((tc) => tc.name).join(', ')}`,
      );

      // Execute regular tools first
      const regularResults = await executeToolCalls(regularCalls, tools, state);

      // Check for errors in tool results
      const hasErrors = regularResults.messages.some((msg: any) => {
        const content =
          typeof msg.content === 'string'
            ? msg.content
            : JSON.stringify(msg.content);
        return (
          content.includes('Error:') ||
          content.includes('error') ||
          content.includes('failed') ||
          content.includes('✖')
        );
      });

      if (hasErrors) {
        console.log(
          '[Tool Node] Tool execution failed - cancelling routing and returning errors to agent',
        );

        // Create explicit cancellation messages for routing calls
        const cancelledRoutingMessages = routingCalls.map((tc) => ({
          role: 'tool',
          content:
            '⚠️ Routing cancelled due to errors in other tool calls. ' +
            'Please fix the errors before attempting to route.',
          name: tc.name,
          tool_call_id: tc.id,
        }));

        // Return errors + cancellation notices (no routing state update)
        return {
          messages: [...regularResults.messages, ...cancelledRoutingMessages],
          shared_artifacts: regularResults.shared_artifacts,
          shared_context: regularResults.shared_context,
          // Explicitly do NOT include routing update
        };
      }

      // All tools succeeded - now execute routing
      console.log(
        '[Tool Node] Regular tools succeeded - executing deferred routing call',
      );
      const routingResults = await executeToolCalls(routingCalls, tools, state);

      // Merge results
      return {
        messages: [...regularResults.messages, ...routingResults.messages],
        shared_artifacts: {
          ...regularResults.shared_artifacts,
          ...routingResults.shared_artifacts,
        },
        shared_context: {
          ...regularResults.shared_context,
          ...routingResults.shared_context,
        },
        routing: routingResults.routing, // Only set routing if all tools succeeded
      };
    }

    // Case 2: Only routing calls or only regular calls
    // Execute normally
    return await executeToolCalls(toolCalls, tools, state);
  };
}

/**
 * Executes a set of tool calls and returns the results with merged artifacts and routing state.
 */
async function executeToolCalls(
  toolCalls: Array<{ id: string; name: string; args: unknown }>,
  tools: StructuredToolInterface[],
  state: AgentState,
): Promise<{
  messages: any[];
  shared_artifacts?: Record<string, unknown>;
  shared_context?: Record<string, unknown>;
  routing?: {
    next_agent?: string;
    reasoning?: string;
    context?: { reasoning?: string; prompt?: string };
  };
}> {
  if (toolCalls.length === 0) {
    return { messages: [] };
  }

  let mergedArtifacts: Record<string, unknown> = {};
  // Start with existing shared_context from state to accumulate across multiple tool calls
  let mergedSharedContext: Record<string, unknown> = state.shared_context
    ? { ...state.shared_context }
    : {};
  let routingUpdate: {
    next_agent?: string;
    reasoning?: string;
    context?: { reasoning?: string; prompt?: string };
  } | null = null;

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
                // Extract routing context (reasoning + prompt) for the next agent
                const routingContext: { reasoning?: string; prompt?: string } =
                  {};
                if (
                  'reasoning' in parsed &&
                  typeof parsed.reasoning === 'string'
                ) {
                  routingContext.reasoning = parsed.reasoning;
                }
                if ('prompt' in parsed && typeof parsed.prompt === 'string') {
                  routingContext.prompt = parsed.prompt;
                }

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
                  // Include context in routing state
                  context:
                    routingContext.reasoning || routingContext.prompt
                      ? routingContext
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
    routing?: {
      next_agent?: string;
      reasoning?: string;
      context?: { reasoning?: string; prompt?: string };
    };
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
}
