import { StateGraph, START, END } from '@langchain/langgraph';
import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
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

export interface SpecialistGraphConfig {
  specialistName: string;
  systemPrompt: string;
  tools: unknown[];
  typedLlm: unknown;
  toolNode: ((state: AgentState) => Promise<{ messages: unknown[] }>) | unknown;
  logger: LoggerService;
}

/**
 * Creates a standardized StateGraph for specialist agents.
 * All specialists follow the same pattern: agent -> conditional edge -> tools/END -> agent
 */
export function buildSpecialistGraph(config: SpecialistGraphConfig) {
  const { specialistName, systemPrompt, tools, typedLlm, toolNode, logger } =
    config;

  const workflow = new StateGraph(SpecialistStateAnnotation)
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

        // Return specialist response
        return {
          messages: [response],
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

        logger.debug('Routing to END');
        return END;
      } catch (error) {
        logger.error('Error in conditional edge:', getErrorMessage(error));
        return END;
      }
    })
    .addEdge('tools', 'agent');

  // Compile without checkpointer (specialists don't need persistence)
  const compiledGraph = workflow.compile();

  logger.debug(`${specialistName} graph compiled successfully`);

  return compiledGraph;
}
