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
 * @param agentName - Optional name of the agent (for filtered workflow views)
 * @param agentTier - Optional tier of the agent ('supervisor' | 'coordinator' | 'specialist')
 * @returns Array of messages with system message first, followed by conversation history
 */
export function buildAgentMessages(
  baseSystemPrompt: string,
  state: AgentState,
  agentName?: string,
  agentTier?: 'supervisor' | 'coordinator' | 'specialist',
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
    // Show full workflow for all agent tiers
    const workflowState = WorkflowManager.formatForPrompt(state);
    systemContent += `\n\n[WORKFLOW STATE]\n${workflowState}`;
    
    // Add specialist-specific assignment instructions
    if (agentTier === 'specialist') {
      systemContent += `\n\nYou are currently assigned to a task in the workflow above. Focus on executing your specific task using your available tools. When complete, report your results using the <task_result> XML format.`;
    }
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
