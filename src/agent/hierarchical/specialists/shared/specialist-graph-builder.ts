import { StateGraph, START, END, interrupt } from '@langchain/langgraph';
import {
  AIMessage,
  AIMessageChunk,
  HumanMessage,
} from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import {
  AgentState,
  SpecialistStateAnnotation,
} from '../../../types/agent-state';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { hasAnyToolCalls } from '../../../utils/tool-call-detection.util';
import { RoutingTool } from '../../tools/routing.tool';
import { createToolNode } from './create-tool-node.util';
import { executeAgentNode } from '../../utils/agent-node.util';

export interface SpecialistGraphConfig {
  specialistName: string;
  systemPrompt: string;
  tools: unknown[];
  typedLlm: BaseChatModel;
  logger: LoggerService;
  /**
   * Whether this specialist is interactive (can wait for user input and route explicitly).
   * - true: Gets route_to tool with specified routing targets. Must explicitly route to end.
   * - false: Auto-completes when no more tool calls. No route_to tool needed.
   * @default false
   */
  interactive?: boolean;
  /**
   * Custom routing targets for interactive specialists.
   * If not provided, defaults to ['wait_for_user', '__end__']
   * @default ['wait_for_user', '__end__']
   */
  routingTargets?: string[];
  /**
   * Optional provider name for message filtering (e.g., 'google', 'openai')
   */
  provider?: string;
  /**
   * Optional TodoService for fetching and displaying todos in system prompt
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  todoService?: any; // Using any to avoid circular dependency
  /**
   * Optional sessionId for todo auto-completion via route_to tool
   */
  sessionId?: string;
  /**
   * Optional LlmProxyService for fallback handling
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  llmProxyService?: any; // Using any to avoid circular dependency
  /**
   * Optional model group for fallback model selection
   */
  modelGroup?: 'quality' | 'fast';
}

/**
 * Creates a standardized StateGraph for specialist agents.
 *
 * Two modes:
 * 1. Interactive (interactive=true): Agent can pause for user input and must explicitly route to __end__
 * 2. Non-interactive (interactive=false): Agent auto-completes when done with tools
 */
export function buildSpecialistGraph(config: SpecialistGraphConfig) {
  const {
    specialistName,
    systemPrompt,
    tools,
    typedLlm,
    logger,
    interactive = true,
    routingTargets = ['wait_for_user', '__end__'],
    provider,
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    todoService,
    sessionId,
    llmProxyService,
    modelGroup,
  } = config;

  // Only add route_to tool for interactive specialists
  let allTools = [...tools];
  if (interactive) {
    const routingTool = new RoutingTool(
      routingTargets,
      logger,
      todoService,
      sessionId,
    );
    allTools = [...tools, routingTool];
  }

  // Create tool node with all tools (including routing tool if interactive)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument
  const toolNode = createToolNode(allTools as any, logger);

  const workflow = new StateGraph(SpecialistStateAnnotation);

  // Only add wait_for_user node for interactive specialists
  if (interactive) {
    workflow.addNode('wait_for_user', (state: AgentState) => {
      // This node calls interrupt() to pause and wait for user input
      logger.debug(
        `wait_for_user node (${specialistName}) - calling interrupt()`,
      );

      // DEBUG: Log state before interrupt
      logger.debug(
        `[PRE-INTERRUPT] ${specialistName} - specialist_messages count: ${state.specialist_messages?.length || 0}`,
      );
      if (state.specialist_messages && state.specialist_messages.length > 0) {
        state.specialist_messages.forEach((msg, idx) => {
          logger.debug(
            `  [PRE-INTERRUPT] Message ${idx + 1}: ${msg.type} from ${msg.from} to ${msg.to}`,
          );
        });
      }

      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const userInput = interrupt('waiting_for_user_input');
      const userInputStr =
        typeof userInput === 'string' ? userInput : String(userInput);

      logger.debug(`User input received after interrupt: ${userInputStr}`);

      // DEBUG: Log state after resume
      logger.debug(
        `[POST-RESUME] ${specialistName} - specialist_messages count: ${state.specialist_messages?.length || 0}`,
      );
      if (state.specialist_messages && state.specialist_messages.length > 0) {
        state.specialist_messages.forEach((msg, idx) => {
          logger.debug(
            `  [POST-RESUME] Message ${idx + 1}: ${msg.type} from ${msg.from} to ${msg.to}`,
          );
        });
      } else {
        logger.warn(
          `[POST-RESUME] ${specialistName} - NO specialist_messages found after resume! This will cause hallucination.`,
        );
      }

      // When resumed, add the user's message to state as HumanMessage
      // Clear routing state to force fresh routing decision
      return {
        messages: [new HumanMessage(userInputStr)],
        routing: {
          next_agent: undefined,
          reasoning: undefined,
        },
      };
    });
  }

  workflow
    .addNode('agent', async (state: AgentState) => {
      // DEBUG: Log specialist_messages at agent node entry
      logger.debug(
        `[AGENT NODE ENTRY] ${specialistName} - specialist_messages count: ${state.specialist_messages?.length || 0}`,
      );
      if (state.specialist_messages && state.specialist_messages.length > 0) {
        const relevantMessages = state.specialist_messages.filter(
          (msg) => msg.to === specialistName,
        );
        logger.debug(
          `  [AGENT NODE ENTRY] ${relevantMessages.length} message(s) addressed to ${specialistName}`,
        );
        relevantMessages.forEach((msg, idx) => {
          logger.debug(
            `    Message ${idx + 1}: ${msg.type} from ${msg.from} (${JSON.stringify(msg.data).substring(0, 100)}...)`,
          );
        });
      } else {
        logger.warn(
          `[AGENT NODE ENTRY] ${specialistName} - NO specialist_messages in state!`,
        );
      }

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
            `Could not get fallback LLM for ${specialistName}: ${getErrorMessage(error)}`,
          );
        }
      }

      return await executeAgentNode(state, typedLlm, logger, {
        agentType: 'specialist',
        agentName: specialistName,
        systemPrompt,
        allowedNodes: ['wait_for_user', '__end__'],
        enableLoopPrevention: false,
        tools: allTools,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        todoService: config.todoService, // Pass todoService for TODO injection
        provider,
        llmProxyService,
        fallbackLlm,
      });
    })
    .addNode('tools', toolNode)
    .addEdge(START, 'agent')
    .addConditionalEdges('agent', (state: AgentState) => {
      try {
        const lastMessage = state.messages[state.messages.length - 1];

        // Check for tool calls using shared utility (handles all formats)
        if (
          lastMessage instanceof AIMessage ||
          lastMessage instanceof AIMessageChunk
        ) {
          if (hasAnyToolCalls(lastMessage)) {
            logger.debug('Routing to tools');
            return 'tools';
          }
        }

        if (interactive) {
          // INTERACTIVE MODE: Check for explicit routing decision
          const nextNode = state.routing?.next_agent;
          if (nextNode) {
            const target = nextNode === '__end__' ? END : nextNode;
            logger.debug(`Routing to: ${String(target)}`);
            return target as string;
          }

          // No routing decision and no tool calls - stay in specialist loop
          // Interactive specialist must explicitly call route_to(__end__) to exit
          logger.debug(
            `No routing decision - staying in ${specialistName} loop (waiting for explicit route_to)`,
          );
          return 'agent';
        } else {
          // NON-INTERACTIVE MODE: Auto-complete when no tool calls
          logger.debug(
            `${specialistName} completed (no tool calls, non-interactive mode)`,
          );
          return END;
        }
      } catch (error) {
        logger.error('Error in conditional edge:', getErrorMessage(error));
        return interactive ? 'agent' : END;
      }
    })
    // Tools route conditionally based on mode
    .addConditionalEdges('tools', (state: AgentState) => {
      try {
        if (interactive) {
          // INTERACTIVE MODE: Check if route_to was called
          const nextNode = state.routing?.next_agent;
          if (nextNode) {
            const target = nextNode === '__end__' ? END : nextNode;
            logger.debug(
              `Tools node (${specialistName}): route_to was called, routing to: ${String(target)}`,
            );
            return target as string;
          }
        }

        // Return to agent for next decision (both modes)
        logger.debug(`Tools node (${specialistName}): returning to agent`);
        return 'agent';
      } catch (error) {
        logger.error(
          `Error in tools conditional edge (${specialistName}):`,
          getErrorMessage(error),
        );
        return 'agent';
      }
    });

  // Only add wait_for_user edge for interactive specialists
  if (interactive) {
    // Type assertion needed because 'wait_for_user' is conditionally added
    (
      workflow as unknown as { addEdge: (from: string, to: string) => void }
    ).addEdge('wait_for_user', 'agent');
  }

  // Compile without checkpointer (specialists don't need persistence)
  const compiledGraph = workflow.compile();

  logger.debug(`${specialistName} graph compiled successfully`);

  return compiledGraph;
}
