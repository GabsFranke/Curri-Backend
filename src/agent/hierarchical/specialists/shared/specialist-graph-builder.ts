import { StateGraph, START, END, interrupt } from '@langchain/langgraph';
import { BaseCheckpointSaver } from '@langchain/langgraph';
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
import { SpecialistRoutingTool } from '../../tools/specialist-routing.tool';
import { createToolNode } from './create-tool-node.util';
import { executeAgentNode } from '../../utils/agent-node.util';
import { calculateSimilarity } from '../../utils/calculateSimilarity';

export interface SpecialistGraphConfig {
  specialistName: string;
  systemPrompt: string;
  tools: unknown[];
  typedLlm: BaseChatModel;
  logger: LoggerService;
  /**
   * Whether this specialist can wait for user input.
   * - true: Can route to wait_for_user or __end__
   * - false: Can only route to __end__ (no wait_for_user)
   * All specialists get the route_to tool and must explicitly route to end.
   * @default true
   */
  interactive?: boolean;
  /**
   * Optional provider name for message filtering (e.g., 'google', 'openai')
   */
  provider?: string;
  /**
   * Optional TodoService for fetching and displaying todos in system prompt
   */
  todoService?: {
    getTodos: (sessionId: string) => Promise<unknown[]>;
    writeTodos: (
      sessionId: string,
      todos: Array<{ id: string; status?: string; content?: string }>,
      operation: 'create' | 'update',
    ) => Promise<unknown>;
  };
  /**
   * Optional sessionId for todo auto-completion via route_to tool
   */
  sessionId?: string;
  /**
   * Optional LlmProxyService for fallback handling
   */
  llmProxyService?: {
    getFallbackChatModel: (
      group: string,
      options?: { streaming?: boolean },
    ) => BaseChatModel | null;
  };
  /**
   * Optional model group for fallback model selection
   */
  modelGroup?: 'quality' | 'fast';
  /**
   * Optional checkpointer for conversation persistence
   * Used when specialist is invoked directly (poweruser mode)
   */
  checkpointer?: BaseCheckpointSaver;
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
    provider,
    sessionId,
  } = config;

  // Extract services separately to avoid unsafe destructuring
  const todoService = config.todoService;
  const llmProxyService = config.llmProxyService;
  const modelGroup = config.modelGroup;

  // Determine allowed routing targets based on interactive flag
  const allowedRoutingTargets = interactive
    ? ['wait_for_user', '__end__']
    : ['__end__'];

  // All specialists get route_to tool (with different allowed targets based on interactive flag)
  const routingTool = new SpecialistRoutingTool(
    logger,
    todoService,
    sessionId,
    allowedRoutingTargets,
  );
  const allTools = [...tools, routingTool];

  // Create tool node with all tools (including routing tool)
  const toolNode = createToolNode(
    allTools as Parameters<typeof createToolNode>[0],
    logger,
  );

  const workflow = new StateGraph(SpecialistStateAnnotation);

  // Only add wait_for_user node if interactive=true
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

      const userInput: unknown = interrupt('waiting_for_user_input');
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
          const fallbackModel = llmProxyService.getFallbackChatModel(
            modelGroup,
            { streaming: true },
          );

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
        allowedNodes: interactive ? ['wait_for_user', '__end__'] : ['__end__'],
        enableLoopPrevention: false,
        tools: allTools,
        todoService, // Pass todoService for TODO injection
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

        // PRIORITY 1: Check for tool calls using shared utility (handles all formats)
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
          // PRIORITY 2: Check for explicit routing decision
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
              logger.debug(
                `Model signaled natural completion (${finishReason || stopReason}) - routing to END`,
              );
              return END;
            }

            // Log unexpected finish_reason for debugging
            if (finishReason && finishReason !== 'stop') {
              logger.warn(
                `${specialistName}: Unexpected finish_reason: ${finishReason}`,
              );
            }
          }

          // LOOP DETECTION: Detect when agent is stuck in a loop
          // This prevents infinite loops when agent forgets to call route_to

          // Collect last 2 agent responses without tool calls for comparison
          const recentResponses: string[] = [];
          for (let i = state.messages.length - 1; i >= 0; i--) {
            const msg = state.messages[i];
            if (
              (msg instanceof AIMessage || msg instanceof AIMessageChunk) &&
              msg.name === specialistName &&
              !hasAnyToolCalls(msg)
            ) {
              // Extract text content for comparison
              const content =
                typeof msg.content === 'string'
                  ? msg.content
                  : Array.isArray(msg.content)
                    ? msg.content
                        .map((c) =>
                          typeof c === 'string'
                            ? c
                            : (c as { text?: string })?.text || '',
                        )
                        .join('')
                    : String(msg.content);
              recentResponses.push(content);

              // Only need last 2 responses for comparison
              if (recentResponses.length >= 2) break;
            } else if (
              (msg instanceof AIMessage || msg instanceof AIMessageChunk) &&
              msg.name === specialistName &&
              hasAnyToolCalls(msg)
            ) {
              // Stop when we hit a tool call - agent was working properly before this
              break;
            } else if (msg.name !== specialistName) {
              // Stop when we hit a message from another agent or user
              break;
            }
          }

          // Check for loops if we have at least 2 consecutive responses
          if (recentResponses.length >= 2) {
            const lastResponse = recentResponses[0];
            const previousResponse = recentResponses[1];

            // Strategy 1: Exact duplicate detection
            if (lastResponse === previousResponse) {
              logger.warn(
                `${specialistName} loop detected: Identical responses generated. Forcing completion.`,
              );
              return END;
            }

            // Strategy 2: High similarity detection (>90% similar)
            const similarity = calculateSimilarity(
              lastResponse,
              previousResponse,
            );
            if (similarity > 0.9) {
              logger.warn(
                `${specialistName} loop detected: Highly similar responses (${(similarity * 100).toFixed(1)}% match). Forcing completion.`,
              );
              return END;
            }
          }

          // No routing decision and no tool calls - stay in specialist loop
          // Interactive specialist must explicitly call route_to(__end__) to exit
          logger.debug(
            `No routing decision - staying in ${specialistName} loop (waiting for explicit route_to)`,
          );

          // Inject a system hint to remind the agent to call route_to if done
          // This helps prevent loops when the agent forgets to route
          const systemHint = new HumanMessage({
            content: `[SYSTEM REMINDER] Your previous response didn't include a routing decision. If your task is complete, call route_to(__end__). If you need user input, call route_to(wait_for_user). If you're still working on the task, you may continue without routing.`,
          });

          // Add hint to state and route back to agent
          state.messages.push(systemHint);

          return 'agent';
        } else {
          // NON-INTERACTIVE MODE: Check for explicit routing decision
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
            // Non-interactive specialists always end on natural completion
            if (finishReason === 'stop' || stopReason === 'end_turn') {
              logger.debug(
                `Model signaled natural completion (${finishReason || stopReason}) - routing to END`,
              );
              return END;
            }

            // Log unexpected finish_reason for debugging
            if (finishReason && finishReason !== 'stop') {
              logger.warn(
                `${specialistName}: Unexpected finish_reason: ${finishReason}`,
              );
            }
          }

          // No routing decision - stay in specialist loop
          logger.debug(
            `No routing decision - staying in ${specialistName} loop (waiting for explicit route_to)`,
          );

          // Inject a system hint to remind the agent to call route_to if done
          const systemHint = new HumanMessage({
            content: `[SYSTEM REMINDER] Your previous response didn't include a routing decision. If your task is complete, call route_to(__end__). If you're still working on the task, you may continue without routing.`,
          });

          state.messages.push(systemHint);

          return 'agent';
        }
      } catch (error) {
        logger.error('Error in conditional edge:', getErrorMessage(error));
        return 'agent';
      }
    })
    // Tools route conditionally
    .addConditionalEdges('tools', (state: AgentState) => {
      try {
        // Check if route_to was called (both interactive and non-interactive modes)
        const nextNode = state.routing?.next_agent;
        if (nextNode) {
          const target = nextNode === '__end__' ? END : nextNode;
          logger.debug(
            `Tools node (${specialistName}): route_to was called, routing to: ${String(target)}`,
          );
          return target as string;
        }

        // Return to agent for next decision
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

  // Only add wait_for_user edge if interactive=true
  if (interactive) {
    // Type assertion needed because 'wait_for_user' is conditionally added
    (
      workflow as unknown as { addEdge: (from: string, to: string) => void }
    ).addEdge('wait_for_user', 'agent');
  }

  // Compile with optional checkpointer
  // When invoked directly (poweruser mode), checkpointer enables conversation persistence
  // When invoked via coordinator, no checkpointer needed (coordinator handles state)

  const compiledGraph = config.checkpointer
    ? workflow.compile({
        checkpointer: config.checkpointer,
      })
    : workflow.compile();

  logger.debug(
    `${specialistName} graph compiled successfully ${config.checkpointer ? 'with checkpointing' : 'without checkpointing'}`,
  );

  return compiledGraph;
}
