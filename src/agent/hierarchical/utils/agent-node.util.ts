import { Command, END } from '@langchain/langgraph';
import { InternalServerErrorException } from '@nestjs/common';
import { AIMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { AgentState } from '../../types/agent-state';
import { buildAgentMessages } from '../../utils/build-agent-messages.util';
import {
  parseRoutingFromResponseWithError,
  stripRoutingTags,
  isValidRoutingDecision,
} from '../../utils/routing-parser.util';
import { hasAnyToolCalls } from './extract-tool-calls.util';

/**
 * Extracts text content from LLM response
 * Handles both string responses and structured responses (e.g., Google Gemini)
 */
function extractTextContent(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }

  // Handle array of content blocks (Google Gemini format)
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === 'string') {
          return block;
        }
        if (block && typeof block === 'object') {
          // Extract text from {type: "text", text: "..."} format
          if ('text' in block && typeof block.text === 'string') {
            return block.text;
          }
          // Skip function calls and other non-text blocks
        }
        return '';
      })
      .join('');
  }

  // Fallback: stringify unknown formats
  return JSON.stringify(content);
}

/**
 * Configuration for agent node behavior
 */
export interface AgentNodeConfig {
  /** Agent type: 'supervisor' or 'coordinator' */
  agentType: 'supervisor' | 'coordinator';
  /** Agent name for logging (e.g., 'Supervisor', 'Profiling Coordinator') */
  agentName: string;
  /** System prompt for the agent */
  systemPrompt: string;
  /** Allowed routing targets for validation */
  allowedNodes: string[];
  /** Whether to enable loop prevention (coordinators only) */
  enableLoopPrevention?: boolean;
  /** Optional tools to bind to the LLM */
  tools?: unknown[];
  /** Optional TodoService for fetching and displaying todos */
  todoService?: any; // Using any to avoid circular dependency
}

/**
 * Shared agent node logic for supervisor and coordinators
 * Handles LLM invocation, response parsing, and routing
 */
export async function executeAgentNode(
  state: AgentState,
  streamingLlm: BaseChatModel,
  logger: LoggerService,
  config: AgentNodeConfig,
): Promise<Command> {
  try {
    logger.debug(
      `${config.agentName} agent node - processing ${state.messages?.length || 0} messages`,
    );

    if (!state.messages || !Array.isArray(state.messages)) {
      throw new InternalServerErrorException(
        'Invalid agent state: messages must be an array',
      );
    }

    // Build messages with agent system prompt
    // Pass agentName and agentTier for todo filtering
    const agentTier: 'supervisor' | 'coordinator' | 'specialist' =
      config.agentType === 'supervisor' ? 'supervisor' : 'coordinator';
    const messages = await buildAgentMessages(
      config.systemPrompt,
      state,
      config.agentName,
      agentTier,
      config.todoService,
    );

    // Log complete system prompt for debugging
    const systemMessage = messages[0];
    const systemPromptContent =
      typeof systemMessage.content === 'string'
        ? systemMessage.content
        : JSON.stringify(systemMessage.content);
    logger.debug(`[SystemPrompt] ${config.agentName}:\n${systemPromptContent}`);

    logger.debug(
      `Invoking LLM with ${messages.length} messages (1 system + ${state.messages.length} from history)`,
    );

    // Bind tools to LLM if provided
    const llmToUse =
      config.tools && config.tools.length > 0
        ? (streamingLlm as any).bindTools(config.tools)
        : streamingLlm;

    // Single LLM call for both conversation and routing
    const response = await llmToUse.invoke(messages);
    
    // Extract text content from structured response (handles Google Gemini format)
    const fullResponse = extractTextContent(response.content);

    logger.debug(`Full LLM response: ${fullResponse}`);

    // Check if response includes tool calls using shared utility
    const hasToolCalls = hasAnyToolCalls(response);

    // Parse routing decision from XML tags with error details
    const routingResult = parseRoutingFromResponseWithError(fullResponse);
    const routingDecision = routingResult.decision;

    // Strip routing tags from user-facing message
    const cleanContent = stripRoutingTags(fullResponse);
    response.content = cleanContent; // Modify response in place

    // Handle no routing decision
    if (!routingDecision) {
      const errorType = routingResult.error?.type || 'unknown';

      // If agent made tool calls, routing is optional - let it continue after tool execution
      if (hasToolCalls) {
        logger.debug(
          'No routing decision but tool calls present - allowing agent to continue after tool execution',
        );

        return new Command({
          update: {
            messages: [response],
            routing: {
              next_node: undefined, // Will route back to agent after tool execution
            },
          },
        });
      }

      // No tool calls and no routing - this is an error, provide feedback
      const errorDetails = routingResult.error?.details || 'Unknown error';

      logger.warn(
        `Routing parse failed (${errorType}): ${routingResult.error?.message}`,
      );

      // Add system feedback message with specific error details
      const feedbackMessage = new AIMessage({
        content: `[SYSTEM ERROR: ${routingResult.error?.message || 'No routing decision provided'}. ${errorDetails}]`,
        additional_kwargs: { is_system_feedback: true },
      });

      return new Command({
        update: {
          messages: [response, feedbackMessage],
          routing: {
            next_node: undefined, // No routing - conditional edge will route back to agent
          },
        },
      });
    }

    // Validate routing decision
    if (!isValidRoutingDecision(routingDecision, config.allowedNodes)) {
      logger.warn(
        `Invalid routing decision: ${routingDecision.next}. Agent must provide valid routing. Valid nodes: ${config.allowedNodes.join(', ')}`,
      );

      // Add system feedback message with valid targets
      const feedbackMessage = new AIMessage({
        content: `[SYSTEM ERROR: Invalid routing target "${routingDecision.next}". Valid targets are: ${config.allowedNodes.join(', ')}. Please provide a valid <routing> decision.]`,
        additional_kwargs: { is_system_feedback: true },
      });

      return new Command({
        update: {
          messages: [response, feedbackMessage],
          routing: {
            next_node: undefined, // Invalid routing - conditional edge will route back to agent
          },
        },
      });
    }

    logger.debug(
      `Routing decision: ${routingDecision.next} - ${routingDecision.reasoning}`,
    );

    // Loop prevention is now handled by todo system
    // Agents track progress via todos instead of workflow state

    // Handle explicit handback to supervisor (coordinators only)
    if (
      config.agentType === 'coordinator' &&
      routingDecision.next === 'supervisor'
    ) {
      logger.debug('Coordinator explicitly handing back to supervisor');
      return new Command({
        goto: END,
        update: {
          messages: [response],
          routing: {
            active_agent: 'supervisor',
            active_specialist: undefined, // Clear specialist when handing back
            next_node: undefined,
            reasoning: routingDecision.reasoning,
          },
        },
      });
    }

    // Handle routing to __end__
    if (routingDecision.next === '__end__') {
      if (config.agentType === 'coordinator') {
        logger.debug(
          'Coordinator routing to __end__ - task complete, bubbling up to supervisor',
        );
        return new Command({
          goto: END,
          update: {
            messages: [response],
            routing: {
              active_agent: 'supervisor', // Reset to supervisor when coordinator completes
              active_specialist: undefined, // Clear specialist
              next_node: undefined,
              reasoning: routingDecision.reasoning,
            },
          },
        });
      } else {
        logger.debug('Supervisor routing to __end__ - conversation complete');
        return new Command({
          goto: END,
          update: {
            messages: [response],
            routing: {
              active_agent: 'supervisor',
              active_specialist: undefined, // Clear specialist
              next_node: undefined,
              reasoning: routingDecision.reasoning,
            },
          },
        });
      }
    }

    // Determine next node
    const nextNode =
      routingDecision.next === '__end__' ? END : routingDecision.next;

    // Build final state update based on agent type
    if (config.agentType === 'supervisor') {
      return new Command({
        goto: nextNode,
        update: {
          messages: [response],
          routing: {
            active_agent:
              routingDecision.next !== '__end__'
                ? routingDecision.next
                : 'supervisor',
            active_specialist: undefined, // Clear specialist when supervisor routes
            next_node: nextNode,
            reasoning: routingDecision.reasoning,
          },
        },
      });
    } else {
      // Coordinator routing logic
      // If routing to wait_for_user, set active_agent to this coordinator
      // Clear active_specialist when coordinator agent runs (not direct specialist routing)
      const coordinatorName = config.agentName
        .toLowerCase()
        .replace(/\s+/g, '_');

      return new Command({
        goto: nextNode,
        update: {
          messages: [response],
          routing: {
            active_agent:
              routingDecision.next === 'wait_for_user'
                ? coordinatorName
                : state.routing?.active_agent || 'supervisor',
            active_specialist: undefined, // Clear when coordinator agent runs
            next_node: nextNode,
            reasoning: routingDecision.reasoning,
          },
        },
      });
    }
  } catch (error) {
    // Check if this is an interrupt exception (which is expected behavior)
    const isInterrupt =
      error &&
      typeof error === 'object' &&
      ('interrupts' in error ||
        ('name' in error && error.name === 'NodeInterrupt'));

    if (isInterrupt) {
      logger.debug('Interrupt detected - propagating to LangGraph');
      throw error;
    }

    const errorMessage = getErrorMessage(error);
    logger.error(`Error in ${config.agentName} agent node:`, errorMessage);
    throw new InternalServerErrorException(errorMessage);
  }
}
