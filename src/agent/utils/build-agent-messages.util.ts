import { BaseMessage, SystemMessage } from '@langchain/core/messages';
import { AgentState } from '../types/agent-state';
import { buildContextDescription } from './context-description.util';
import { WorkflowManager } from './workflow-manager.util';
import { formatToolSummary } from './format-tool-summary.util';

/**
 * Builds the complete messages array for LLM invocation with dynamic system message.
 * This ensures the system message is always first (required for Gemini compatibility).
 *
 * @param baseSystemPrompt - The base system prompt for the agent
 * @param state - The current agent state
 * @returns Array of messages with system message first, followed by conversation history
 */
export function buildAgentMessages(
  baseSystemPrompt: string,
  state: AgentState,
): BaseMessage[] {
  const messages: BaseMessage[] = [];

  // Build system message with context dynamically
  let systemContent = baseSystemPrompt;

  // Add working context if present
  if (state.context && Object.keys(state.context).length > 0) {
    const contextDesc = buildContextDescription(
      state.context as unknown as Record<string, unknown>,
    );
    systemContent += `\n\n[WORKING CONTEXT]\n${contextDesc}`;
  }

  // Add workflow state if present
  if (state.workflow_plan && state.workflow_plan.length > 0) {
    const workflowState = WorkflowManager.formatForPrompt(state);
    systemContent += `\n\n[WORKFLOW STATE]\n${workflowState}`;
  }

  // Add tool summary if present (for coordinators to see specialist actions)
  if (state.trackedToolCalls && state.trackedToolCalls.length > 0) {
    const toolSummary = formatToolSummary(state.trackedToolCalls);
    if (toolSummary) {
      systemContent += `\n\n${toolSummary}`;
    }
  }

  messages.push(new SystemMessage({ content: systemContent }));

  // Add conversation history from state (no system messages in state.messages)
  messages.push(...state.messages);

  return messages;
}
