import {
  START,
  StateGraph,
  interrupt,
  END,
  Command,
} from '@langchain/langgraph';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import {
  AgentState,
  CoordinatorStateAnnotation,
} from '../../../types/agent-state';
import {
  HumanMessage,
  AIMessage,
  AIMessageChunk,
} from '@langchain/core/messages';
import { executeAgentNode } from '../../utils/agent-node.util';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { TodoService } from 'src/task-management/services';
import { TodoWriteTool, TodoReadTool } from '../../tools';
import { CoordinatorRoutingTool } from '../../tools/coordinator-routing.tool';
import { hasAnyToolCalls } from '../../../utils/tool-call-detection.util';
import { createToolNode } from '../../specialists/shared/create-tool-node.util';

export interface CoordinatorGraphConfig {
  coordinatorName: string;
  systemPrompt: string;
  specialists: Record<
    string,
    Runnable | ((state: AgentState) => Promise<Partial<AgentState>>)
  >;
  typedLlm: BaseChatModel;
  logger: LoggerService;
  todoService: TodoService;
  taskManagementService?: unknown; // Optional for abort signal access
  llmProxyService?: unknown; // Optional for fallback handling
  sessionId: string;
  provider?: string;
  modelGroup?: 'quality' | 'fast'; // Optional for fallback model selection
  /**
   * Optional checkpointer for conversation persistence
   * Used when coordinator is invoked directly (poweruser mode)
   */
  checkpointer?: BaseCheckpointSaver;
}

/**
 * Creates a standardized StateGraph for coordinator agents.
 *
 * Coordinators orchestrate specialist agents and handle:
 * - Direct routing to specialists
 * - Delegate sequences (specialist-to-specialist without coordinator hops)
 * - User interaction via wait_for_user node
 * - Tool execution and routing decisions
 *
 * @param config Configuration for the coordinator graph
 * @returns Compiled coordinator graph with independent checkpointer
 */
export function buildCoordinatorGraph(
  config: CoordinatorGraphConfig,
): Runnable {
  const {
    coordinatorName,
    systemPrompt,
    specialists,
    typedLlm,
    logger,
    todoService,
    taskManagementService,
    llmProxyService,
    sessionId,
    provider,
    modelGroup,
  } = config;

  // Get specialist names from the specialists object
  const specialistNames = Object.keys(specialists);

  // Create TodoWriteTool for coordinator
  const todoWriteTool = new TodoWriteTool(todoService, sessionId);

  // Create TodoReadTool for coordinator
  const todoReadTool = new TodoReadTool(todoService, sessionId);

  // Create CoordinatorRoutingTool with allowed specialist targets + __end__
  const routingTool = new CoordinatorRoutingTool(
    [...specialistNames, '__end__'],
    logger,
  );

  const tools = [todoWriteTool, todoReadTool, routingTool];

  // Define allowed routing targets for validation (specialists + wait_for_user + __end__)
  const allowedNodes = [...specialistNames, 'wait_for_user', '__end__'];

  logger.debug(
    `${coordinatorName} initialized with ${specialistNames.length} specialist(s) and ${tools.length} tool(s)`,
  );

  // Build the StateGraph
  const workflow = new StateGraph(CoordinatorStateAnnotation)
    .addNode('wait_for_user', (state: AgentState) => {
      // This node calls interrupt() to pause and wait for user input
      logger.debug(
        `wait_for_user node (${coordinatorName}) - calling interrupt()`,
      );

      // DEBUG: Log state before interrupt
      logger.debug(
        `[PRE-INTERRUPT] ${coordinatorName} - specialist_messages count: ${state.specialist_messages?.length || 0}`,
      );
      if (state.specialist_messages && state.specialist_messages.length > 0) {
        state.specialist_messages.forEach((msg, idx) => {
          logger.debug(
            `  [PRE-INTERRUPT] Message ${idx + 1}: ${msg.type} from ${msg.from} to ${msg.to}`,
          );
        });
      }

      const userInput: unknown = interrupt('waiting_for_user_input');
      const userInputStr =
        typeof userInput === 'string' ? userInput : String(userInput);

      logger.debug(`User input received after interrupt: ${userInputStr}`);

      // DEBUG: Log state after resume
      logger.debug(
        `[POST-RESUME] ${coordinatorName} - specialist_messages count: ${state.specialist_messages?.length || 0}`,
      );
      if (state.specialist_messages && state.specialist_messages.length > 0) {
        state.specialist_messages.forEach((msg, idx) => {
          logger.debug(
            `  [POST-RESUME] Message ${idx + 1}: ${msg.type} from ${msg.from} to ${msg.to}`,
          );
        });
      } else {
        logger.warn(
          `[POST-RESUME] ${coordinatorName} - NO specialist_messages found after resume! This will cause hallucination.`,
        );
      }

      // When resumed, add the user's message to state as HumanMessage
      // Clear routing state (but keep active_specialist for direct routing)
      return {
        messages: [new HumanMessage(userInputStr)],
        routing: {
          next_agent: undefined,
          reasoning: undefined,
          active_specialist: state.routing?.active_specialist, // Preserve for direct routing
        },
      };
    })
    .addNode('agent', async (state: AgentState) => {
      // Get fallback LLM if llmProxyService is available
      let fallbackLlm: BaseChatModel | undefined;
      if (llmProxyService && modelGroup) {
        try {
          // Use getFallbackChatModel which handles provider selection internally
          const fallbackModel = (
            llmProxyService as {
              getFallbackChatModel: (
                group: string,
                options?: { streaming?: boolean },
              ) => BaseChatModel | null;
            }
          ).getFallbackChatModel(modelGroup, { streaming: true });

          fallbackLlm = fallbackModel || undefined;
        } catch (error) {
          logger.warn(
            `Could not get fallback LLM for ${coordinatorName}: ${getErrorMessage(error)}`,
          );
        }
      }

      const update = await executeAgentNode(state, typedLlm, logger, {
        agentType: 'coordinator',
        agentName: coordinatorName,
        systemPrompt,
        allowedNodes,
        enableLoopPrevention: true,
        tools,
        todoService,
        taskManagementService,
        provider,
        llmProxyService,
        fallbackLlm,
      });

      return new Command({ update });
    })
    // Add tools node to execute tool calls (including route_to)
    .addNode('tools', createToolNode(tools))
    // Add sequence_router node to handle delegate_sequence logic
    .addNode('sequence_router', (state: AgentState) => {
      const delegateSequence = state.routing?.delegate_sequence;

      if (delegateSequence && delegateSequence.length > 0) {
        // Pop the next specialist from the sequence
        const nextSpecialist = delegateSequence[0];
        const remainingSequence = delegateSequence.slice(1);

        logger.debug(`Delegate sequence: routing to ${nextSpecialist.agent}`);
        logger.debug(
          `Remaining sequence: ${remainingSequence.length > 0 ? remainingSequence.map((s) => s.agent).join(' -> ') : 'none'}`,
        );

        // Update state with next specialist and remaining sequence
        return {
          routing: {
            ...state.routing,
            next_agent: nextSpecialist.agent,
            delegate_sequence:
              remainingSequence.length > 0 ? remainingSequence : undefined,
            context: nextSpecialist.prompt
              ? { prompt: nextSpecialist.prompt }
              : state.routing?.context,
          },
        };
      }

      // No delegate sequence, clear it and return to coordinator agent
      logger.debug('Sequence complete, returning to agent');

      return {
        routing: {
          ...state.routing,
          delegate_sequence: undefined,
          next_agent: 'agent',
        },
      };
    });

  // Add specialist nodes
  for (const [specialistName, specialistGraph] of Object.entries(specialists)) {
    workflow.addNode(specialistName, specialistGraph);
  }

  // Entry point routing: check if a specialist is active (direct handoff)
  workflow.addConditionalEdges(START, (state: AgentState) => {
    try {
      const activeSpecialist = state.routing?.active_specialist;
      logger.debug(
        `Entry point routing - active_specialist: ${activeSpecialist}`,
      );

      // If a specialist is waiting, route directly to it (bypass coordinator agent)
      if (activeSpecialist && specialistNames.includes(activeSpecialist)) {
        return activeSpecialist;
      }

      // Otherwise, route to coordinator agent for decision
      return 'agent';
    } catch (error) {
      logger.error('Error in entry point routing:', getErrorMessage(error));
      return 'agent'; // Default to coordinator agent on error
    }
  });

  // Route based on tool calls first, then routing state, then natural completion
  workflow.addConditionalEdges('agent', (state: AgentState) => {
    try {
      const lastMessage = state.messages[state.messages.length - 1];

      // PRIORITY 1: Check for tool calls first
      if (
        lastMessage instanceof AIMessage ||
        lastMessage instanceof AIMessageChunk
      ) {
        if (hasAnyToolCalls(lastMessage)) {
          logger.debug('Routing to tools');
          return 'tools';
        }
      }

      // PRIORITY 2: Check for routing decision in state (explicit route_to call)
      const nextNode = state.routing?.next_agent;
      if (nextNode) {
        const target = nextNode === '__end__' ? END : nextNode;
        logger.debug(`Explicit routing to: ${String(target)}`);
        return target as string;
      }

      // PRIORITY 3: Check for natural completion via finish_reason
      if (lastMessage instanceof AIMessage) {
        const finishReason = (
          lastMessage.response_metadata as Record<string, unknown>
        )?.finish_reason as string | undefined;
        const stopReason = (
          lastMessage.response_metadata as Record<string, unknown>
        )?.stop_reason as string | undefined;

        // Check both finish_reason (OpenAI/GLM) and stop_reason (Anthropic)
        if (finishReason === 'stop' || stopReason === 'end_turn') {
          // Only end if no active specialist is waiting
          if (!state.routing?.active_specialist) {
            logger.debug(
              `Model signaled natural completion (${finishReason || stopReason}) - routing to END`,
            );
            return END;
          } else {
            logger.debug(
              `Natural completion detected but active_specialist (${state.routing.active_specialist}) is waiting - not ending`,
            );
          }
        }

        // Log unexpected finish_reason for debugging
        if (finishReason && finishReason !== 'stop') {
          logger.warn(
            `${coordinatorName}: Unexpected finish_reason: ${finishReason}`,
          );
        }
      }

      // Default to END if no routing decision
      logger.debug('No routing decision - defaulting to END');
      return END;
    } catch (error) {
      logger.error('Error in conditional edge:', getErrorMessage(error));
      return END;
    }
  });

  // Tools route conditionally: if route_to was called, go directly to target
  // Otherwise, return to agent for next decision
  workflow.addConditionalEdges('tools', (state: AgentState) => {
    try {
      // DEBUG: Log routing state
      logger.debug(
        `Tools conditional edge - routing state: ${JSON.stringify(state.routing)}`,
      );

      // Check for direct routing decision (includes sequence_router)
      const nextNode = state.routing?.next_agent;
      if (nextNode) {
        const target = nextNode === '__end__' ? END : nextNode;
        logger.debug(
          `Tools node: route_to was called, routing directly to: ${String(target)}`,
        );
        return target as string;
      }

      // No routing decision, return to agent
      logger.debug('Tools node: returning to agent');
      return 'agent';
    } catch (error) {
      logger.error('Error in tools conditional edge:', getErrorMessage(error));
      return 'agent';
    }
  });

  // Specialists return to sequence_router which handles delegate_sequence
  for (const specialistName of specialistNames) {
    workflow.addEdge(
      specialistName as
        | 'wait_for_user'
        | '__start__'
        | 'tools'
        | 'agent'
        | 'sequence_router',
      'sequence_router',
    );
  }

  // sequence_router routes conditionally based on delegate_sequence
  workflow.addConditionalEdges(
    'sequence_router',
    (state: AgentState): string => {
      const nextAgent = state.routing?.next_agent;
      if (nextAgent) {
        if (nextAgent === '__end__') {
          logger.debug('Sequence router: routing to END');
          return END;
        }
        logger.debug(`Sequence router: routing to ${String(nextAgent)}`);
        return nextAgent as string;
      }
      logger.debug('Sequence router: returning to agent');
      return 'agent';
    },
  );

  // wait_for_user returns to agent after user responds
  workflow.addEdge('wait_for_user', 'agent');

  // Compile with checkpointer
  // When invoked directly (poweruser mode), use provided checkpointer for conversation persistence
  // When invoked via supervisor, use independent checkpointer for task memory

  const compiledGraph = config.checkpointer
    ? workflow.compile({
        checkpointer: config.checkpointer,
      })
    : workflow.compile({ checkpointer: true });

  logger.debug(
    `${coordinatorName} graph compiled successfully with ${config.checkpointer ? 'provided' : 'independent'} checkpointer`,
  );

  return compiledGraph;
}
