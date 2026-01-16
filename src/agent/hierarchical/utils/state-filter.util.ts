import { AgentState, SpecialistActionRecord } from '../../types/agent-state';
import { LoggerService } from 'src/logger/logger.service';
import {
  hasAnyToolCalls,
  extractToolCalls,
} from '../../utils/tool-call-detection.util';
import {
  BaseMessage,
  HumanMessage,
  ToolMessage,
  AIMessage,
  SystemMessage,
} from '@langchain/core/messages';
import { Runnable } from '@langchain/core/runnables';

/**
 * Filters messages to remove tool-related content.
 * This prevents agents from seeing parent's internal tool execution details.
 *
 * Strategy:
 * - Keep all HumanMessages (user input)
 * - Keep AIMessages without tool_calls (clean responses)
 * - Remove all ToolMessages
 * - Remove all AIMessages with tool_calls (prevents leaking parent's tool usage)
 *
 * Note: Does NOT filter context messages on INPUT - those are regenerated fresh by buildAgentMessages.
 * Context messages are only filtered on OUTPUT (see filterSpecialistOutputState).
 *
 * This prevents:
 * 1. Specialists learning about other specialists from coordinator's tool calls
 * 2. Context bloat from tool execution details
 * 3. Agents seeing routing decisions or internal orchestration logic
 *
 * @param messages - Array of messages to filter
 * @param logger - Logger instance for debugging
 * @param contextName - Name for logging context
 * @returns Filtered messages array
 */
export function filterToolMessages(
  messages: BaseMessage[],
  logger: LoggerService,
  contextName: string,
): BaseMessage[] {
  const originalCount = messages.length;

  const filtered = messages.filter((msg) => {
    // Keep HumanMessages (user input)
    if (msg instanceof HumanMessage) {
      return true;
    }
    // Check by type string as fallback or for custom implementations
    if (msg.getType() === 'human') {
      return true;
    }

    // Filter out ToolMessages completely
    if (msg instanceof ToolMessage || msg.getType() === 'tool') {
      return false;
    }

    // Handle AIMessages
    if (msg instanceof AIMessage || msg.getType() === 'ai') {
      // Filter out AIMessages with tool_calls in ANY format (prevents leaking parent's tool usage)
      // This checks: tool_calls, additional_kwargs.tool_calls, functionCall in content, nested JSON
      if (hasAnyToolCalls(msg)) {
        return false;
      }
      // Keep AIMessages without tool_calls (clean responses)
      return true;
    }

    // Filter out any other message types (including SystemMessages)
    // Context messages will be regenerated fresh by buildAgentMessages
    return false;
  });

  logger.debug(
    `Filtered messages for ${contextName}: ${originalCount} -> ${filtered.length} messages`,
  );

  return filtered;
}

/**
 * Filters specialist OUTPUT state to remove tool-related messages before returning to coordinator.
 * This prevents bloating the coordinator's context with internal tool execution details.
 *
 * Strategy:
 * - Keep all AIMessages without tool_calls (specialist responses)
 * - Remove all HumanMessages (coordinator already has them in its context)
 * - Remove all ToolMessages and AIMessages with tool_calls
 * - Remove context SystemMessages (dynamic context injection)
 * - Track tool calls in structured action records for coordinator visibility
 *
 * This prevents:
 * 1. Context bloat from tool execution details
 * 2. Coordinator re-processing user messages that were already handled
 * 3. Infinite loops where coordinator re-routes to the same specialist
 * 4. Stale context messages from specialists
 *
 * @param result - The specialist's returned state
 * @param logger - Logger instance for debugging
 * @param specialistName - Name of the specialist for logging
 * @returns Filtered state with only specialist responses and action records
 */
export function filterSpecialistOutputState(
  result: AgentState,
  logger: LoggerService,
  specialistName: string,
): AgentState {
  const originalCount = result.messages?.length || 0;
  const trackedToolCalls: string[] = [];

  const filteredMessages = (result.messages || []).filter((msg) => {
    // Filter out merged SystemMessages (will be regenerated fresh)
    if (msg instanceof SystemMessage || msg.getType() === 'system') {
      const kwargs = msg.additional_kwargs;
      if (kwargs?.is_context_message || kwargs?.is_merged_system_message) {
        return false;
      }
    }

    // Filter out HumanMessages (coordinator already has them)
    if (msg instanceof HumanMessage || msg.getType() === 'human') {
      return false;
    }

    // Filter out ToolMessages completely
    if (msg instanceof ToolMessage || msg.getType() === 'tool') {
      return false;
    }

    // Handle AIMessages
    if (msg instanceof AIMessage || msg.getType() === 'ai') {
      // Track tool calls by name before filtering (checks ALL formats)
      if (hasAnyToolCalls(msg)) {
        const toolCalls = extractToolCalls(msg);
        toolCalls.forEach((toolCall) => {
          const toolName = toolCall.name || 'unknown_tool';
          trackedToolCalls.push(toolName);
        });
        // Filter out AIMessages with tool_calls in ANY format
        return false;
      }
      // Keep AIMessages without tool_calls (specialist responses)
      return true;
    }

    // Filter out any other message types
    return false;
  });

  logger.debug(
    `Filtered ${specialistName} OUTPUT: ${originalCount} -> ${filteredMessages.length} messages`,
  );

  if (trackedToolCalls.length > 0) {
    logger.debug(
      `${specialistName} used tools: ${trackedToolCalls.join(', ')}`,
    );
  }

  // Create action record for this specialist
  const actionRecord: SpecialistActionRecord[] =
    trackedToolCalls.length > 0
      ? [
          {
            specialist: specialistName,
            toolsUsed: trackedToolCalls,
            timestamp: Date.now(),
          },
        ]
      : [];

  return {
    ...result,
    messages: filteredMessages,
    trackedToolCalls: actionRecord.length > 0 ? actionRecord : undefined,
  };
}

/**
 * Creates a wrapper function for a specialist subgraph that filters state on INPUT and OUTPUT.
 * Use this to wrap specialist invocations in coordinator graphs.
 *
 * This wrapper:
 * 1. Filters INPUT: Removes coordinator's tool calls before passing to specialist
 * 2. Invokes specialist with clean state
 * 3. Filters OUTPUT: Removes specialist's tool calls before returning to coordinator
 *
 * This prevents specialists from:
 * - Learning about other specialists from coordinator's tool calls
 * - Seeing coordinator's routing decisions or internal logic
 * - Bloating coordinator context with their own tool execution details
 *
 * Note: routing_context is automatically preserved in state by the route_to tool
 *
 * @param subgraph - The compiled specialist subgraph
 * @param logger - Logger instance
 * @param specialistName - Name of the specialist for logging
 * @returns Wrapper function that invokes subgraph with filtered state
 */
export function createSpecialistWrapper(
  subgraph: Runnable<AgentState, AgentState>,
  logger: LoggerService,
  specialistName: string,
): (state: AgentState) => Promise<AgentState> {
  return async (state: AgentState): Promise<AgentState> => {
    logger.debug(`Invoking ${specialistName} with input/output filtering`);

    // STEP 1: Filter INPUT - Remove coordinator's tool calls
    const cleanMessages = filterToolMessages(
      state.messages || [],
      logger,
      `${specialistName} INPUT`,
    );

    const filteredInput: AgentState = {
      ...state,
      messages: cleanMessages,
      // routing_context is preserved automatically from state
    };

    // STEP 2: Invoke specialist with clean state
    // Subgraph.invoke returns partial state, we generally cast or trust it matches AgentState structure
    const result = await subgraph.invoke(filteredInput);

    // STEP 3: Filter OUTPUT - Remove specialist's tool calls
    const filteredOutput = filterSpecialistOutputState(
      result,
      logger,
      specialistName,
    );

    return filteredOutput;
  };
}
