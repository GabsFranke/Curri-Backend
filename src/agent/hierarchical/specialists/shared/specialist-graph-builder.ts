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
import { parseRoutingFromResponse, stripRoutingTags } from '../../../utils/routing-parser.util';

export interface SpecialistGraphConfig {
  specialistName: string;
  systemPrompt: string;
  tools: unknown[];
  typedLlm: unknown;
  toolNode: ((state: AgentState) => Promise<{ messages: unknown[] }>) | unknown;
  logger: LoggerService;
  /** Parent coordinator name (e.g., 'document_coordinator', 'profiling_coordinator') */
  parentCoordinator: string;
}

/**
 * Creates a standardized StateGraph for specialist agents.
 * All specialists follow the same pattern: agent -> conditional edge -> tools/wait_for_user/END -> agent
 */
export function buildSpecialistGraph(config: SpecialistGraphConfig) {
  const { specialistName, systemPrompt, tools, typedLlm, toolNode, logger, parentCoordinator } =
    config;

  const workflow = new StateGraph(SpecialistStateAnnotation)
    .addNode('wait_for_user', (state: AgentState) => {
      // This node calls interrupt() to pause and wait for user input
      logger.debug(`wait_for_user node (${specialistName}) - calling interrupt()`);
      const userInput = interrupt('waiting_for_user_input');

      logger.debug(`User input received after interrupt: ${userInput}`);

      // When resumed, add the user's message to state as HumanMessage
      // Clear routing state to force fresh routing decision
      return {
        messages: [new HumanMessage(userInput)],
        routing: {
          next_node: undefined,
          reasoning: undefined,
        },
      };
    })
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
        const messages = buildAgentMessages(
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

        const llmWithTools = (typedLlm as any).bindTools(tools);

        const response = await invokeWithRetry(
          llmWithTools as unknown as Runnable<
            BaseMessage[],
            AIMessage | AIMessageChunk
          >,
          messages,
          logger,
        );

        // Parse routing decision from response
        const responseContent =
          typeof response.content === 'string'
            ? response.content
            : JSON.stringify(response.content);

        const routingDecision = parseRoutingFromResponse(responseContent);

        // Strip routing tags from user-facing message
        const cleanContent = stripRoutingTags(responseContent);

        // Create clean message for user
        const cleanMessage = new AIMessage({
          content: cleanContent,
          tool_calls: response.tool_calls,
          id: response.id,
        });

        // Return specialist response with routing state
        // If routing to wait_for_user, set active_agent to parent coordinator AND active_specialist to this specialist
        // If routing to END, clear active_specialist (task complete)
        const routingState = routingDecision
          ? {
              next_node: routingDecision.next,
              reasoning: routingDecision.reasoning,
              active_agent:
                routingDecision.next === 'wait_for_user'
                  ? parentCoordinator
                  : undefined,
              active_specialist:
                routingDecision.next === 'wait_for_user'
                  ? specialistName.toLowerCase().replace(/\s+/g, '_')
                  : undefined, // Clear when not waiting (END or other routing)
            }
          : undefined;

        return {
          messages: [cleanMessage],
          routing: routingState,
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

        // Check for tool calls first (highest priority)
        if (
          lastMessage instanceof AIMessage ||
          lastMessage instanceof AIMessageChunk
        ) {
          if (lastMessage.tool_calls && lastMessage.tool_calls.length > 0) {
            logger.debug('Routing to tools');
            return 'tools';
          }

          // Check for functionCall format (fallback)
          if (Array.isArray(lastMessage.content)) {
            const hasFunctionCall = lastMessage.content.some(
              (item: unknown) => {
                const contentItem = item as {
                  functionCall?: { name: string };
                };
                return (
                  contentItem.functionCall && contentItem.functionCall.name
                );
              },
            );
            if (hasFunctionCall) {
              logger.debug('Routing to tools (functionCall format)');
              return 'tools';
            }
          }
        }

        // Check for routing decision
        const nextNode = state.routing?.next_node;
        if (nextNode) {
          const target = nextNode === '__end__' ? END : nextNode;
          logger.debug(`Routing to: ${String(target)}`);
          return target as string;
        }

        // Default to END if no routing decision
        logger.debug('No routing decision - defaulting to END');
        return END;
      } catch (error) {
        logger.error('Error in conditional edge:', getErrorMessage(error));
        return END;
      }
    })
    .addEdge('tools', 'agent')
    .addEdge('wait_for_user', 'agent');

  // Compile without checkpointer (specialists don't need persistence)
  const compiledGraph = workflow.compile();

  logger.debug(`${specialistName} graph compiled successfully`);

  return compiledGraph;
}
