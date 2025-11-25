import { BaseMessage, SystemMessage } from '@langchain/core/messages';
import { AgentState } from '../types/agent-state';
import { buildContextDescription } from './context-description.util';
import { formatToolSummary } from './format-tool-summary.util';
import { TodoService } from '../../task-management/services/todo.service';
import { TodoFormatter } from '../../task-management/utils/todo-formatter.util';

/**
 * Builds the complete messages array for LLM invocation with dynamic system message.
 * This ensures the system message is always first (required for Gemini compatibility).
 *
 * @param baseSystemPrompt - The base system prompt for the agent
 * @param state - The current agent state
 * @param agentName - Optional name of the agent (for filtered todo views)
 * @param agentTier - Optional tier of the agent ('supervisor' | 'coordinator' | 'specialist')
 * @param todoService - Optional TodoService instance for fetching todos
 * @returns Array of messages with system message first, followed by conversation history
 */
export async function buildAgentMessages(
  baseSystemPrompt: string,
  state: AgentState,
  agentName?: string,
  agentTier?: 'supervisor' | 'coordinator' | 'specialist',
  todoService?: TodoService,
): Promise<BaseMessage[]> {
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

  // Add shared context if present (for agent-to-agent data passing)
  if (state.shared_context && Object.keys(state.shared_context).length > 0) {
    systemContent += `\n\n[SHARED CONTEXT]\nThe following data has been prepared by previous agents:\n${JSON.stringify(state.shared_context, null, 2)}`;
  }

  // Add tool summary if present (for coordinators to see specialist actions)
  if (state.trackedToolCalls && state.trackedToolCalls.length > 0) {
    const toolSummary = formatToolSummary(state.trackedToolCalls);
    if (toolSummary) {
      systemContent += `\n\n${toolSummary}`;
    }
  }

  // Add todos if todoService is provided and we have session context
  if (todoService && state.context?.sessionId && agentName && agentTier) {
    try {
      const sessionId = state.context.sessionId as string;
      const todos = await todoService.getTodosForAgent(
        sessionId,
        agentName,
        agentTier,
      );

      if (todos.length > 0) {
        let todoSection = '';

        switch (agentTier) {
          case 'supervisor':
            todoSection = TodoFormatter.formatForSupervisor(todos);
            break;
          case 'coordinator':
            todoSection = TodoFormatter.formatForCoordinator(todos, agentName);
            break;
          case 'specialist':
            todoSection = TodoFormatter.formatForSpecialist(todos, agentName);
            break;
        }

        if (todoSection) {
          systemContent += `\n\n${todoSection}`;
        }
      }
    } catch (error) {
      // Log error but don't fail the entire message building process
      // This ensures that if todo fetching fails, the agent can still function
      console.error('Error fetching todos for agent:', error);
    }
  }

  messages.push(new SystemMessage({ content: systemContent }));

  // Add conversation history from state (no system messages in state.messages)
  messages.push(...state.messages);

  return messages;
}
