import { AgentState, SpecialistActionRecord } from '../../types/agent-state';
import { LoggerService } from 'src/logger/logger.service';
import { WorkflowManager } from '../../utils/workflow-manager.util';
import {
  parseTaskResultFromResponse,
  stripTaskResultTags,
} from '../../utils/routing-parser.util';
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
 * Processes a specialist's response to extract task results, strip XML tags,
 * and update workflow state. This should be called INSIDE the specialist's
 * agent node before returning the response.
 *
 * @param response - The LLM response (AIMessage or AIMessageChunk)
 * @param state - Current agent state
 * @param logger - Logger instance
 * @param specialistName - Name of the specialist for logging
 * @returns State update object with cleaned message and workflow updates
 */
export function processSpecialistResponse(
  response: AIMessage | AIMessageChunk,
  state: AgentState,
  logger: LoggerService,
  specialistName: string,
): Partial<AgentState> {
  // Extract message content
  const messageContent =
    typeof response.content === 'string'
      ? response.content
      : JSON.stringify(response.content);

  // Parse task result from XML tags
  const taskResult = parseTaskResultFromResponse(messageContent);

  // Strip task_result XML from message content
  // This ensures the user-facing message is clean
  const cleanContent = stripTaskResultTags(messageContent);
  response.content = cleanContent; // Modify response in place

  // Determine workflow update based on task result
  let workflowUpdate: Partial<AgentState> = {};

  if (!taskResult) {
    // No task result XML - specialist is still working, don't change workflow state
    logger.debug(
      `${specialistName} did not provide task_result XML, continuing work`,
    );
    // Don't modify workflow state - let the specialist continue
    workflowUpdate = {};
  } else if (taskResult.success) {
    // Task completed successfully
    logger.debug(
      `${specialistName} completed task: ${taskResult.message || 'no summary'}`,
    );
    workflowUpdate = WorkflowManager.completeTask(state, {
      summary: taskResult.message,
      warnings: taskResult.warnings,
    });
  } else {
    // Task failed
    logger.warn(
      `${specialistName} failed task: ${taskResult.message || 'no error message'}`,
    );
    workflowUpdate = WorkflowManager.failTask(
      state,
      taskResult.message || 'Task failed',
    );
  }

  // Return state update with cleaned message and workflow updates
  return {
    messages: [response], // Response with cleaned content
    ...workflowUpdate, // Workflow state updates
  };
}

/**
 * Creates a wrapper function for a specialist subgraph that filters state on return.
 * Use this to wrap specialist invocations in coordinator graphs.
 *
 * Note: With the new processSpecialistResponse utility, specialists handle their own
 * task result processing internally. This wrapper now only filters messages to prevent
 * context bloat.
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
    // Specialist already processed task results internally
    const filtered = filterSpecialistState(result, logger, specialistName);

    return filtered;
  };
}
