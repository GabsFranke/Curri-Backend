import { BaseMessage, SystemMessage } from '@langchain/core/messages';
import { AgentState } from '../types/agent-state';
import { buildContextDescription } from './context-description.util';
import { formatToolSummary } from './format-tool-summary.util';
import { TodoService } from '../../task-management/services/todo.service';
import { LoggerService } from 'src/logger/logger.service';
// Imported from the source file rather than the hierarchical barrel: that
// barrel re-exports the coordinator and supervisor modules, which import back
// into this util, and the resulting cycle leaves SupervisorAgentService
// undefined when Nest scans SupervisorAgentModule.
import { TodoFormatter } from '../hierarchical/utils/todo-formatter.util';

/**
 * Builds the complete messages array for LLM invocation.
 * Ensures all SystemMessages come first (required by Gemini).
 * Adds dynamic context as a separate SystemMessage that gets persisted in state.
 *
 * @param baseSystemPrompt - The base system prompt for the agent
 * @param state - The current agent state
 * @param agentName - Optional name of the agent (for filtered todo views)
 * @param agentTier - Optional tier of the agent ('supervisor' | 'coordinator' | 'specialist')
 * @param todoService - Optional TodoService instance for fetching todos
 * @returns Array of messages with ALL system messages first, then conversation history
 */
export async function buildAgentMessages(
  baseSystemPrompt: string,
  state: AgentState,
  agentName?: string,
  agentTier?: 'supervisor' | 'coordinator' | 'specialist',
  todoService?: TodoService,
  logger?: LoggerService,
): Promise<BaseMessage[]> {
  logger?.log(
    `[buildAgentMessages] Building msg for agentName: ${agentName}, agentTier: ${agentTier}`,
  );

  // Separate system messages from other messages in state
  const systemMessages: SystemMessage[] = [];
  const nonSystemMessages: BaseMessage[] = [];

  for (const msg of state.messages) {
    const msgType = msg.constructor?.name || '';
    const msgRole = (msg as { role?: string }).role;

    if (msgType === 'SystemMessage' || msgRole === 'system') {
      systemMessages.push(msg as SystemMessage);
    } else {
      nonSystemMessages.push(msg);
    }
  }

  // Debug: Log what we found in state
  if (logger && systemMessages.length > 0) {
    logger.debug(
      `[buildAgentMessages] Found ${systemMessages.length} SystemMessages in state`,
    );
  }

  // Build final messages array
  const messages: BaseMessage[] = [];

  // Gemini requires ONLY ONE SystemMessage at the start
  // Merge all system content into a single message
  const systemParts: string[] = [];

  // 1. Static system prompt (always first part)
  systemParts.push(baseSystemPrompt);

  // 2. Build context section
  const contextItems: string[] = [];

  // Add working context if present
  if (state.context && Object.keys(state.context).length > 0) {
    const contextDesc = buildContextDescription(
      state.context as unknown as Record<string, unknown>,
    );
    contextItems.push(`[WORKING CONTEXT]\n${contextDesc}`);
  }

  // Add specialist messages if this is a specialist (moved from separate section)
  if (agentTier === 'specialist' && agentName) {
    // Debug: Log all available messages
    if (logger) {
      if (state.specialist_messages && state.specialist_messages.length > 0) {
        logger.debug(
          `[build-agent-messages] Total specialist_messages in state: ${state.specialist_messages.length}`,
        );
        state.specialist_messages.forEach((msg) => {
          logger.debug(
            `[specialist_messages] ${msg.type}: ${msg.from} → ${msg.to}`,
          );
        });
      } else {
        logger.debug(
          `[build-agent-messages] No specialist_messages in state for ${agentName}`,
        );
      }
    }

    // Filter messages: addressed to this specialist
    const relevantMessages = (state.specialist_messages || []).filter(
      (msg) => msg.to === agentName,
    );

    if (logger) {
      logger.debug(
        `[build-agent-messages] Filtered ${relevantMessages.length} message(s) for ${agentName}`,
      );
    }

    if (relevantMessages.length > 0) {
      const messageParts: string[] = [];
      messageParts.push('[SHARED CONTEXT]');
      messageParts.push(
        'The following data has been prepared by other specialists:',
      );
      messageParts.push('');

      relevantMessages.forEach((msg, idx) => {
        messageParts.push(`Message ${idx + 1}: ${msg.type}`);
        messageParts.push(`From: ${msg.from}`);
        messageParts.push('');
        messageParts.push('```json');
        const jsonData = JSON.stringify(msg.data, null, 2);
        messageParts.push(jsonData);
        messageParts.push('```');
        if (idx < relevantMessages.length - 1) {
          messageParts.push('');
        }

        // Debug: Log message size
        if (logger) {
          logger.debug(
            `[specialist_messages] Message ${idx + 1} (${msg.type}) size: ${jsonData.length} chars`,
          );
        }
      });

      const fullContext = messageParts.join('\n');
      contextItems.push(fullContext);

      if (logger) {
        logger.debug(
          `[specialist_messages] Injected ${relevantMessages.length} message(s) for ${agentName} (total: ${fullContext.length} chars)`,
        );
      }
    }
  }

  // Add tool summary if present (for coordinators to see specialist actions)
  if (state.trackedToolCalls && state.trackedToolCalls.length > 0) {
    const toolSummary = formatToolSummary(state.trackedToolCalls);
    if (toolSummary) {
      contextItems.push(toolSummary);
    }
  }

  // Add context section if we have any context
  if (contextItems.length > 0) {
    systemParts.push(
      `<working_context>\n${contextItems.join('\n\n')}\n</working_context>`,
    );
  }

  // 3. Build todo section FIRST (before routing context)
  // This ensures coordinators see current task list before routing decisions
  // Debug: Log all conditions for TODO injection
  if (logger) {
    logger.debug(
      `[buildAgentMessages] TODO injection check - todoService: ${!!todoService}, sessionId: ${!!state.context?.sessionId}, agentName: ${agentName}, agentTier: ${agentTier}`,
    );
    if (state.context) {
      logger.debug(
        `[buildAgentMessages] state.context keys: ${Object.keys(state.context).join(', ')}`,
      );
      logger.debug(
        `[buildAgentMessages] state.context.sessionId value: ${String(state.context.sessionId)}`,
      );
    } else {
      logger.debug(`[buildAgentMessages] state.context is undefined/null`);
    }
  }

  if (todoService && state.context?.sessionId && agentName && agentTier) {
    try {
      const sessionId = state.context.sessionId as string;
      if (logger) {
        logger.debug(
          `[buildAgentMessages] Fetching todos for agent: ${agentName}, tier: ${agentTier}, sessionId: ${sessionId}`,
        );
      }

      const todos = await todoService.getTodosForAgent(
        sessionId,
        agentName,
        agentTier,
      );

      if (logger) {
        logger.debug(
          `[buildAgentMessages] Retrieved ${todos.length} todo(s) for ${agentName}`,
        );
      }

      if (todos.length > 0) {
        let todoContent = '';

        switch (agentTier) {
          case 'supervisor':
            // Supervisors see all todos
            todoContent = TodoFormatter.formatForSupervisor(todos);
            break;
          case 'coordinator':
            // Coordinators see all todos
            todoContent = TodoFormatter.formatForSupervisor(todos);
            break;
          case 'specialist':
            // Specialists only see their filtered todos
            todoContent = TodoFormatter.formatForSpecialist(todos, agentName);
            break;
        }

        if (todoContent) {
          systemParts.push(`<todo>\n${todoContent}\n</todo>`);
          if (logger) {
            logger.debug(
              `[buildAgentMessages] Injected TODO section for ${agentName} (${todoContent.length} chars)`,
            );
          }
        } else {
          if (logger) {
            logger.debug(
              `[buildAgentMessages] TodoFormatter returned empty content for ${agentName}`,
            );
          }
        }
      } else {
        if (logger) {
          logger.debug(
            `[buildAgentMessages] No todos found for ${agentName} - skipping TODO section`,
          );
        }
      }
    } catch (error) {
      // Log error but don't fail the entire message building process
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      if (logger) logger.error('Error fetching todos for agent:', error);
    }
  } else {
    // Log why TODO injection was skipped
    const reasons: string[] = [];
    if (!todoService) reasons.push('todoService is null/undefined');
    if (!state.context?.sessionId)
      reasons.push('state.context.sessionId is null/undefined');
    if (!agentName) reasons.push('agentName is null/undefined');
    if (!agentTier) reasons.push('agentTier is null/undefined');

    if (logger) {
      const agentNameStr = agentName ?? 'unknown';
      logger.warn(
        `[buildAgentMessages] Skipping TODO injection for ${agentNameStr} - Reasons: ${reasons.join(', ')}`,
      );
    }
  }

  // 4. Build routing context section AFTER todos (for all agents)
  // This comes after todos so coordinators check task completion status
  // Use routing.context from state (set by route_to tool)
  if (
    state.routing?.context &&
    (('task_status' in state.routing.context &&
      state.routing.context.task_status) ||
      ('completed_todos' in state.routing.context &&
        state.routing.context.completed_todos) ||
      ('reasoning' in state.routing.context &&
        state.routing.context.reasoning) ||
      ('prompt' in state.routing.context && state.routing.context.prompt))
  ) {
    const routingContext = formatRoutingContext(
      state.routing.context as {
        task_status?: string;
        completed_todos?: string[];
        reasoning?: string;
        prompt?: string;
      },
    );
    if (routingContext) {
      systemParts.push(
        `<routing_context>\n${routingContext}\n</routing_context>`,
      );
      if (logger) {
        logger.debug(
          `[routing_context] Added routing context to system prompt`,
        );
      }
    }
  }

  // 5. Add any other SystemMessages from state (excluding old context messages)
  const otherSystemMessages = systemMessages.filter(
    (msg) =>
      !(msg.additional_kwargs as { is_context_message?: boolean })
        ?.is_context_message,
  );
  for (const sysMsg of otherSystemMessages) {
    const content =
      typeof sysMsg.content === 'string'
        ? sysMsg.content
        : JSON.stringify(sysMsg.content);
    systemParts.push(content);
  }

  // Create single merged SystemMessage (required by Gemini)
  const msg = systemParts.join('\n\n---\n\n');
  messages.push(
    new SystemMessage({
      content: msg,
      additional_kwargs: {
        is_merged_system_message: true,
        // The static prompt is the first static_prompt_length characters;
        // addPromptCachePoint splits it from the per-call context there.
        static_prompt_length: baseSystemPrompt.length,
      },
    }),
  );

  // if (logger) {
  //   logger.debug(`[SystemPrompt: ${agentName}]: ${msg}`);
  // }

  // 6. Add non-system conversation history (Human, AI, Tool messages)
  messages.push(...nonSystemMessages);

  // Debug: Log final message structure
  const messageTypes = messages.map((m) => {
    const type =
      m.constructor?.name || (m as { role?: string }).role || 'unknown';
    return type;
  });
  if (logger)
    logger.debug(
      `[buildAgentMessages] Final message order: ${messageTypes.join(' -> ')}`,
    );

  return messages;
}

/**
 * Format routing context for display
 * @param result Parsed routing tool result
 * @returns Formatted string
 */
function formatRoutingContext(result: {
  task_status?: string;
  completed_todos?: string[];
  reasoning?: string;
  prompt?: string;
}): string | null {
  const parts: string[] = [];

  // Task status is most important - show it first and prominently
  if (result.task_status) {
    parts.push(`Task Status: ${result.task_status.toUpperCase()}`);
  }

  // Show completed todos prominently
  if (result.completed_todos && result.completed_todos.length > 0) {
    parts.push(`Completed Todos: ${result.completed_todos.join(', ')}`);
  }

  if (result.reasoning) {
    parts.push(`Reasoning: ${result.reasoning}`);
  }

  if (result.prompt) {
    parts.push(`Prompt: ${result.prompt}`);
  }

  return parts.length > 0 ? parts.join('\n\n') : null;
}
