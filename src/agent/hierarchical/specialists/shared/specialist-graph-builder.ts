import { StateGraph, START, END, interrupt } from '@langchain/langgraph';
import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
  HumanMessage,
} from '@langchain/core/messages';
import { Runnable } from '@langchain/core/runnables';
import { InternalServerErrorException } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';
import {
  AgentState,
  SpecialistStateAnnotation,
} from '../../../types/agent-state';
import { buildAgentMessages } from '../../../utils/build-agent-messages.util';
import { invokeWithRetry } from '../../../utils/invoke-with-retry.util';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { hasAnyToolCalls } from '../../utils/extract-tool-calls.util';
import { RoutingTool } from '../../tools/routing.tool';
import { createToolNode } from './create-tool-node.util';

export interface SpecialistGraphConfig {
  specialistName: string;
  systemPrompt: string;
  tools: unknown[];
  typedLlm: unknown;
  logger: LoggerService;
  /**
   * Whether this specialist is interactive (can wait for user input and route explicitly).
   * - true: Gets route_to tool with wait_for_user and __end__ targets. Must explicitly route to end.
   * - false: Auto-completes when no more tool calls. No route_to tool needed.
   * @default false
   */
  interactive?: boolean;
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
  } = config;

  // Only add route_to tool for interactive specialists
  let allTools = [...tools];
  if (interactive) {
    const routingTool = new RoutingTool(['wait_for_user', '__end__'], logger);
    allTools = [...tools, routingTool];
  }

  // Create tool node with all tools (including routing tool if interactive)
  const toolNode = createToolNode(allTools as any);

  const workflow = new StateGraph(SpecialistStateAnnotation);

  // Only add wait_for_user node for interactive specialists
  if (interactive) {
    workflow.addNode('wait_for_user', (_state: AgentState) => {
      // This node calls interrupt() to pause and wait for user input
      logger.debug(
        `wait_for_user node (${specialistName}) - calling interrupt()`,
      );
      const userInput = interrupt('waiting_for_user_input');

      logger.debug(`User input received after interrupt: ${userInput}`);

      // When resumed, add the user's message to state as HumanMessage
      // Clear routing state to force fresh routing decision
      return {
        messages: [new HumanMessage(userInput)],
        routing: {
          next_agent: undefined,
          reasoning: undefined,
        },
      };
    });
  }

  workflow
    .addNode('agent', async (state: AgentState) => {
      try {
        logger.debug(
          `${specialistName} agent node - processing ${state.messages?.length || 0} messages`,
        );

        if (!state.messages || !Array.isArray(state.messages)) {
          throw new InternalServerErrorException(
            'Invalid agent state: messages must be an array',
          );
        }

        // Build messages with specialist system prompt
        const messages = await buildAgentMessages(
          systemPrompt,
          state,
          specialistName.toLowerCase().replace(/\s+/g, '_'),
          'specialist',
        );

        // Log complete system prompt for debugging (includes workflow state)
        const systemMessage = messages[0];
        const systemPromptContent =
          typeof systemMessage.content === 'string'
            ? systemMessage.content
            : JSON.stringify(systemMessage.content);
        logger.debug(
          `[SystemPrompt] ${specialistName}:\n${systemPromptContent}`,
        );

        logger.debug(
          `Invoking LLM with ${messages.length} messages (1 system + ${state.messages.length} from history)`,
        );

        const llmWithTools = (typedLlm as any).bindTools(allTools);

        const response = await invokeWithRetry(
          llmWithTools as unknown as Runnable<
            BaseMessage[],
            AIMessage | AIMessageChunk
          >,
          messages,
          logger,
        );

        // Return response with tool calls - no XML parsing needed
        // Tool node will handle route_to tool and update routing state
        // Clear routing decision fields to force fresh routing
        return {
          messages: [response],
          routing: {
            ...state.routing,
            next_agent: undefined,
            reasoning: undefined,
          },
        };
      } catch (error) {
        const errorMessage = getErrorMessage(error);
        logger.error(`Error in ${specialistName} agent node: ${errorMessage}`);
        throw new InternalServerErrorException(errorMessage);
      }
    })
    .addNode('tools', toolNode as any)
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
    (workflow as any).addEdge('wait_for_user', 'agent');
  }

  // Compile without checkpointer (specialists don't need persistence)
  const compiledGraph = workflow.compile();

  logger.debug(`${specialistName} graph compiled successfully`);

  return compiledGraph;
}
