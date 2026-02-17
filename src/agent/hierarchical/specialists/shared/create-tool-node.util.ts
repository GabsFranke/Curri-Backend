import { StructuredToolInterface } from '@langchain/core/tools';
import { AgentState, SpecialistMessage } from '../../../types/agent-state';
import { extractToolCalls } from '../../utils/extract-tool-calls.util';
import { LoggerService } from 'src/logger/logger.service';
import { ToolMessage, BaseMessage } from '@langchain/core/messages';
import { createToolNotFoundError } from '../../../utils/tool-error-handler.util';

interface RoutingContext {
  task_status?: string;
  completed_todos?: string[];
  reasoning?: string;
  prompt?: string;
}

interface DelegateSequenceStep {
  agent: string;
  prompt?: string;
}

interface RoutingUpdate {
  next_agent?: string;
  reasoning?: string;
  context?: RoutingContext;
  delegate_sequence?: DelegateSequenceStep[];
}

interface ParsedToolOutput {
  shared_artifacts?: Record<string, unknown>;
  specialist_messages?: SpecialistMessage[];
  next_agent?: string;
  reasoning?: string;
  prompt?: string;
  delegate_sequence?: DelegateSequenceStep[];
  [key: string]: unknown;
}

interface ToolExecutionResult {
  messages: BaseMessage[];
  shared_artifacts?: Record<string, unknown>;
  specialist_messages?: SpecialistMessage[];
  routing?: RoutingUpdate;
  hasErrors?: boolean; // Track if any tool execution threw an exception
  errorDetails?: Array<{ toolName: string; error: string }>; // Details of failed tools
}

/**
 * Creates a standardized tool node for specialist agents.
 * Handles both standard tool_calls format and functionCall format (including nested/double-encoded).
 *
 * Implements deferred routing pattern:
 * - When agent calls tools in parallel with route_to, executes all tools first
 * - Only routes if all tools succeed
 * - On error, cancels routing and returns errors to agent for retry
 *
 * @param tools - Array of tools available to the specialist
 * @param logger - Optional logger for debugging
 * @returns Tool node function that executes tools and returns tool messages
 */
export function createToolNode(
  tools: StructuredToolInterface[],
  logger?: LoggerService,
) {
  return async (
    state: AgentState,
    config?: {
      configurable?: {
        emitUiAction?: (
          uiAction: import('../../../dto/ui-action.dto').UiActionDto,
        ) => void;
      };
    },
  ): Promise<Partial<AgentState>> => {
    const lastMessage = state.messages[state.messages.length - 1];

    // Extract tool calls using shared utility
    const toolCalls = extractToolCalls(lastMessage);

    if (!lastMessage || toolCalls.length === 0) {
      return { messages: [] };
    }

    // Extract emitUiAction callback from config
    const emitUiAction = config?.configurable?.emitUiAction;

    // Check if routing is being called in parallel with other tools
    const hasRoutingCall = toolCalls.some((tc) => tc.name === 'route_to');
    const hasOtherCalls = toolCalls.some((tc) => tc.name !== 'route_to');
    const isDeferredRouting = hasRoutingCall && hasOtherCalls;

    if (isDeferredRouting) {
      if (logger) {
        const regularTools = toolCalls
          .filter((tc) => tc.name !== 'route_to')
          .map((tc) => tc.name);
        logger.debug(
          `[Tool Node] Deferred routing: executing ${regularTools.join(', ')} before routing`,
        );
      }

      // Execute regular tools first
      const regularToolCalls = toolCalls.filter((tc) => tc.name !== 'route_to');
      const regularResults = await executeToolCalls(
        regularToolCalls,
        tools,
        state,
        logger,
        emitUiAction, // Pass callback
      );

      // Check if any tools threw exceptions (tracked during execution)
      if (regularResults.hasErrors) {
        if (logger) {
          logger.debug(
            '[Tool Node] Tool execution failed - cancelling routing and returning detailed errors to agent',
          );
          regularResults.errorDetails?.forEach((err) => {
            logger.debug(`  - Failed tool: ${err.toolName} - ${err.error}`);
          });
        }

        // Find the routing tool call to create cancellation message
        const routingCall = toolCalls.find((tc) => tc.name === 'route_to');
        if (routingCall) {
          // Build detailed error summary for the agent
          const errorDetails = (regularResults.errorDetails || [])
            .map((err) => `  • Tool "${err.toolName}" failed: ${err.error}`)
            .join('\n');

          const cancelMessage = new ToolMessage({
            content:
              '⚠️ Routing cancelled because some tool calls failed.\n\n' +
              'Failed tools:\n' +
              errorDetails +
              '\n\nPlease review the errors above, fix the issues, and try again.',
            name: 'route_to',
            tool_call_id: routingCall.id,
          });

          // Return ALL tool results (successes + errors) + cancellation message
          // This way the agent sees what succeeded and what failed
          return buildStateUpdate({
            messages: [...regularResults.messages, cancelMessage],
            shared_artifacts: regularResults.shared_artifacts,
            specialist_messages: regularResults.specialist_messages,
            // routing intentionally omitted to cancel routing
          });
        }
      }

      if (logger) {
        logger.debug(
          '[Tool Node] All tools succeeded - proceeding with routing',
        );
      }

      // All regular tools succeeded, now execute routing
      const routingToolCalls = toolCalls.filter((tc) => tc.name === 'route_to');
      const routingResults = await executeToolCalls(
        routingToolCalls,
        tools,
        state,
        logger,
        emitUiAction, // Pass callback
      );

      // Merge results
      return buildStateUpdate({
        messages: [...regularResults.messages, ...routingResults.messages],
        shared_artifacts: {
          ...regularResults.shared_artifacts,
          ...routingResults.shared_artifacts,
        },
        specialist_messages: [
          ...(regularResults.specialist_messages || []),
          ...(routingResults.specialist_messages || []),
        ],
        routing: routingResults.routing,
      });
    }

    // No deferred routing - execute all tools together
    const results = await executeToolCalls(
      toolCalls,
      tools,
      state,
      logger,
      emitUiAction,
    );
    return buildStateUpdate(results);
  };
}

/**
 * Helper to build state update with only defined fields.
 * Omits undefined fields to preserve existing state values.
 */
function buildStateUpdate(
  results: Partial<ToolExecutionResult>,
): Partial<AgentState> {
  const update: Partial<AgentState> = {};

  if (results.messages) {
    update.messages = results.messages;
  }

  if (results.shared_artifacts) {
    update.shared_artifacts = results.shared_artifacts;
  }

  if (results.specialist_messages) {
    update.specialist_messages = results.specialist_messages;
  }

  if (results.routing) {
    update.routing = results.routing;
  }

  return update;
}

/**
 * Executes a set of tool calls and returns the results with merged artifacts and routing state.
 */
async function executeToolCalls(
  toolCalls: Array<{ id: string; name: string; args: unknown }>,
  tools: StructuredToolInterface[],
  state: AgentState,
  logger?: LoggerService,
  emitUiAction?: (
    uiAction: import('../../../dto/ui-action.dto').UiActionDto,
  ) => void,
): Promise<ToolExecutionResult> {
  if (toolCalls.length === 0) {
    return { messages: [] };
  }

  let mergedArtifacts: Record<string, unknown> = {};
  const mergedSpecialistMessages: SpecialistMessage[] = [];
  let routingUpdate: RoutingUpdate | null = null;
  const errorDetails: Array<{ toolName: string; error: string }> = [];

  const toolMessages = await Promise.all(
    toolCalls.map(async (toolCall) => {
      const tool = tools.find((t) => t.name === toolCall.name);
      if (!tool) {
        const { sanitizedName, errorMessage } = createToolNotFoundError(
          toolCall.name,
        );
        errorDetails.push({ toolName: sanitizedName, error: errorMessage });
        return new ToolMessage({
          content: `Error: ${errorMessage}`,
          name: sanitizedName,
          tool_call_id: toolCall.id,
        });
      }

      try {
        const result: unknown = await tool.invoke(toolCall.args, {
          configurable: {
            state,
            context: state.context,
            emitUiAction, // Pass callback to tools
          },
        });

        // Extract artifacts and shared context from tool response if present
        let contentStr: string;
        if (typeof result === 'string') {
          contentStr = result;
          try {
            const parsed = JSON.parse(result) as ParsedToolOutput;
            if (parsed && typeof parsed === 'object') {
              // Check for shared_artifacts
              if (
                'shared_artifacts' in parsed &&
                parsed.shared_artifacts &&
                typeof parsed.shared_artifacts === 'object'
              ) {
                mergedArtifacts = {
                  ...mergedArtifacts,
                  ...parsed.shared_artifacts,
                };
              }

              // Check for specialist_messages (for agent-to-agent data passing)
              if (
                'specialist_messages' in parsed &&
                Array.isArray(parsed.specialist_messages)
              ) {
                const messages = parsed.specialist_messages;
                mergedSpecialistMessages.push(...messages);

                // Debug: Log specialist messages being added
                if (logger) {
                  logger.debug(
                    `[create-tool-node] Tool ${toolCall.name} added ${messages.length} specialist message(s)`,
                  );
                  messages.forEach((msg) => {
                    logger.debug(
                      `  - Message: ${msg.type} from ${msg.from} to ${msg.to}`,
                    );
                  });
                }
              }

              // Check for routing information from route_to tool
              if (toolCall.name === 'route_to' && parsed.next_agent) {
                // Extract routing context (task_status + completed_todos + reasoning + prompt) for the next agent
                const routingContext: RoutingContext = {};
                if (typeof parsed.task_status === 'string') {
                  routingContext.task_status = parsed.task_status;
                }
                if (
                  Array.isArray(parsed.completed_todos) &&
                  parsed.completed_todos.length > 0
                ) {
                  routingContext.completed_todos = parsed.completed_todos;
                }
                if (typeof parsed.reasoning === 'string') {
                  routingContext.reasoning = parsed.reasoning;
                }
                if (typeof parsed.prompt === 'string') {
                  routingContext.prompt = parsed.prompt;
                }

                routingUpdate = {
                  next_agent: parsed.next_agent,
                  reasoning:
                    typeof parsed.reasoning === 'string'
                      ? parsed.reasoning
                      : undefined,
                  // Include context in routing state
                  context:
                    routingContext.task_status ||
                    routingContext.completed_todos ||
                    routingContext.reasoning ||
                    routingContext.prompt
                      ? routingContext
                      : undefined,
                  // Include delegate_sequence if present
                  ...(parsed.delegate_sequence &&
                    Array.isArray(parsed.delegate_sequence) && {
                      delegate_sequence: parsed.delegate_sequence,
                    }),
                };
              }
            }
          } catch {
            // Not JSON or no artifacts, use as-is
          }
        } else {
          contentStr = JSON.stringify(result);
        }

        return new ToolMessage({
          content: contentStr,
          name: toolCall.name,
          tool_call_id: toolCall.id,
        });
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

        // Track this error
        errorDetails.push({ toolName: toolCall.name, error: errorMessage });

        return new ToolMessage({
          content: `Error: ${errorMessage}`,
          name: toolCall.name,
          tool_call_id: toolCall.id,
        });
      }
    }),
  );

  // Build result object
  const result: ToolExecutionResult = {
    messages: toolMessages,
  };

  // Track if any tools failed
  if (errorDetails.length > 0) {
    result.hasErrors = true;
    result.errorDetails = errorDetails;
  }

  // Only include shared_artifacts if any were found
  if (Object.keys(mergedArtifacts).length > 0) {
    result.shared_artifacts = mergedArtifacts;
  }

  // Only include specialist_messages if any were found
  if (mergedSpecialistMessages.length > 0) {
    result.specialist_messages = mergedSpecialistMessages;
  }

  // Update routing state if route_to was called
  if (routingUpdate) {
    result.routing = routingUpdate;
  }

  return result;
}
