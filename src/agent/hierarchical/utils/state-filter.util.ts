import { AgentState, SpecialistActionRecord } from '../../types/agent-state';
import { LoggerService } from 'src/logger/logger.service';
import { AIMessage, AIMessageChunk } from '@langchain/core/messages';

/**
 * Filters specialist state to remove tool-related messages before returning to coordinator.
 * This prevents bloating the coordinator's context with internal tool execution details.
 *
 * Strategy:
 * - Keep all AIMessages without tool_calls (specialist responses)
 * - Remove all HumanMessages (coordinator already has them in its context)
 * - Remove all ToolMessages and AIMessages with tool_calls
 * - Track tool calls in structured action records for coordinator visibility
 *
 * This prevents:
 * 1. Context bloat from tool execution details
 * 2. Coordinator re-processing user messages that were already handled
 * 3. Infinite loops where coordinator re-routes to the same specialist
 *
 * @param result - The specialist's returned state
 * @param logger - Logger instance for debugging
 * @param specialistName - Name of the specialist for logging
 * @returns Filtered state with only specialist responses and action records
 */
export function filterSpecialistState(
  result: AgentState,
  logger: LoggerService,
  specialistName: string,
): AgentState {
  const originalCount = result.messages?.length || 0;
  const trackedToolCalls: string[] = [];

  const filteredMessages = (result.messages || []).filter((msg: any) => {
    const messageType = msg.constructor?.name || '';
    const messageRole = msg.role;

    // Filter out HumanMessages (coordinator already has them)
    if (messageType === 'HumanMessage' || messageRole === 'human') {
      return false;
    }

    // Filter out ToolMessages completely
    if (messageType === 'ToolMessage' || messageRole === 'tool') {
      return false;
    }

    // Handle AIMessages
    if (messageType === 'AIMessage' || messageRole === 'assistant') {
      // Track tool calls by name before filtering
      if (msg.tool_calls && msg.tool_calls.length > 0) {
        msg.tool_calls.forEach((toolCall: any) => {
          const toolName = toolCall.name || 'unknown_tool';
          trackedToolCalls.push(toolName);
        });
        // Filter out AIMessages with tool_calls
        return false;
      }
      // Keep AIMessages without tool_calls (specialist responses)
      return true;
    }

    // Filter out any other message types
    return false;
  });

  logger.debug(
    `Filtered ${specialistName} state: ${originalCount} -> ${filteredMessages.length} messages`,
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
 * Creates a wrapper function for a specialist subgraph that filters state on return.
 * Use this to wrap specialist invocations in coordinator graphs.
 *
 * This wrapper filters messages to prevent context bloat by removing tool-related details.
 *
 * @param subgraph - The compiled specialist subgraph
 * @param logger - Logger instance
 * @param specialistName - Name of the specialist for logging
 * @returns Wrapper function that invokes subgraph and filters returned state
 */
export function createSpecialistWrapper(
  subgraph: any,
  logger: LoggerService,
  specialistName: string,
): (state: AgentState) => Promise<AgentState> {
  return async (state: AgentState) => {
    logger.debug(`Invoking ${specialistName} with state transformation`);
    const result = await subgraph.invoke(state);

    // Filter messages to remove tool-related details
    const filtered = filterSpecialistState(result, logger, specialistName);

    return filtered;
  };
}
