import { END } from '@langchain/langgraph';
import { InternalServerErrorException } from '@nestjs/common';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage, BaseMessage } from '@langchain/core/messages';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { AgentState } from '../../types/agent-state';
import { buildAgentMessages } from '../../utils/build-agent-messages.util';
import {
  invokeWithRetry,
  QuotaExceededError,
} from '../../utils/invoke-with-retry.util';
import { hasAnyToolCalls } from '../../utils/tool-call-detection.util';
import { filterMessagesForProvider } from './filter-messages-for-provider.util';
import { addPromptCachePoint } from './add-prompt-cache-point.util';
import {
  normalizeToolCalls,
  repairToolCallHistory,
} from './tool-call-recovery.util';
import { quotaEventEmitter } from '../../utils/quota-event-emitter';

/**
 * Extracts text content from LLM response
 * Handles both string responses and structured responses (e.g., Google Gemini)
 * Strips Gemini control tags (<ctrlN>) that interfere with tool call parsing
 */
function extractTextContent(content: unknown): string {
  let text = '';

  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    // Handle array of content blocks (Google Gemini format)
    text = content
      .map((block) => {
        if (typeof block === 'string') {
          return block;
        }
        if (block && typeof block === 'object') {
          // Extract text from {type: "text", text: "..."} format
          const blockObj = block as { text?: unknown };
          if ('text' in block && typeof blockObj.text === 'string') {
            return blockObj.text;
          }
          // Skip function calls and other non-text blocks
        }
        return '';
      })
      .join('');
  } else {
    // Fallback: stringify unknown formats
    text = JSON.stringify(content);
  }

  // Strip Gemini control tags (<ctrl46>, <ctrl0>, etc.)
  // These tags interfere with tool call parsing and should be removed
  return text.replace(/<ctrl\d+>/g, '');
}

/**
 * Configuration for agent node behavior
 */
export interface AgentNodeConfig {
  /** Agent type: 'supervisor', 'coordinator', or 'specialist' */
  agentType: 'supervisor' | 'coordinator' | 'specialist';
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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  todoService?: any; // Using any to avoid circular dependency
  /** Optional provider name for message filtering (e.g., 'google', 'openai') */
  provider?: string;
  /** Optional TaskManagementService for accessing abort signals */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  taskManagementService?: any; // Using any to avoid circular dependency
  /** Optional LlmProxyService for fallback handling */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  llmProxyService?: any; // Using any to avoid circular dependency
  /** Optional fallback LLM for quota errors */
  fallbackLlm?: BaseChatModel;
}

/**
 * Shared agent node logic for all agent tiers (supervisor, coordinators, specialists)
 * Handles LLM invocation with retry logic and returns state update
 * Routing is handled by the route_to tool, not XML parsing
 *
 * Note: LangGraph passes the abort signal through the stream config, not through node parameters.
 * The signal is automatically propagated to the LLM invocation via the runnable's invoke method.
 */
export async function executeAgentNode(
  state: AgentState,
  streamingLlm: BaseChatModel,
  logger: LoggerService,
  config: AgentNodeConfig,
): Promise<{
  messages: BaseMessage[];
  routing?: Partial<AgentState['routing']>;
}> {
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

    // Tool calls the provider would reject are repaired in what is sent
    const messages = repairToolCallHistory(
      await buildAgentMessages(
        config.systemPrompt,
        state,
        config.agentName,
        config.agentType, // agentType is already 'supervisor' | 'coordinator' | 'specialist'
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
        config.todoService,
        logger,
      ),
    );

    logger.debug(
      `Invoking LLM with ${messages.length} messages (1 system + ${state.messages.length} from history)`,
    );

    // An agent built without a provider runs on the default one, resolved
    // the same way getChatModel resolved it, so the cache point follows it.
    const primaryProvider =
      config.provider ??
      (
        config.llmProxyService as
          | { getProviderName?: () => string | undefined }
          | undefined
      )?.getProviderName?.();

    // ChatBedrockConverse keeps its model id in `model`; the cache point
    // goes only to a Claude model, so a model without an id gets none.
    const primaryModelId = (streamingLlm as { model?: string }).model;

    // Filter messages for provider compatibility (removes unsupported properties)
    // Google Gemini doesn't support the 'name' parameter on messages
    // Claude on Bedrock gets a prompt cache point after the static system prompt
    const filteredMessages = addPromptCachePoint(
      filterMessagesForProvider(messages, config.provider),
      primaryProvider,
      primaryModelId,
    );

    // Bind tools to LLM if provided
    const llmToUse =
      config.tools && config.tools.length > 0
        ? (
            streamingLlm as BaseChatModel & {
              bindTools: (tools: unknown[]) => BaseChatModel;
            }
          ).bindTools(config.tools)
        : streamingLlm;

    // Extract abort signal from task management service if available
    // This allows us to check for cancellation during LLM invocations
    let abortSignal: AbortSignal | undefined;
    if (config.taskManagementService && state.context?.taskId) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
        const task = config.taskManagementService.getTask(
          state.context.taskId as string,
        );
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        if (task?.abortController) {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
          abortSignal = task.abortController.signal;
        }
      } catch {
        // Task might not exist or be accessible - continue without signal
        logger.debug(
          `Could not access abort signal for task ${state.context.taskId as string}`,
        );
      }
    }

    // Invoke LLM with retry logic - response may include tool calls
    // Pass abort signal for cancellation checks during retries
    // Returns null if all retries result in empty responses
    let response: AIMessage | null = null;
    let usedFallback = false;

    try {
      response = (await invokeWithRetry(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
        llmToUse as unknown as Runnable,
        filteredMessages,
        logger,
        5, // maxAttempts
        abortSignal, // Pass abort signal for cancellation checks
        (quotaError: QuotaExceededError) => {
          // Quota error callback - log for now
          logger.warn(
            `Quota error detected in ${config.agentName}: ${quotaError.message}`,
          );
        },
        config.agentName, // Pass agent name for UI notifications
        state.context?.sessionId as string | undefined, // Pass session ID
        state.context?.taskId as string | undefined, // Pass task ID
      )) as AIMessage | null;
    } catch (error: unknown) {
      // Check if this is a quota error and we have a fallback
      const errorMessage = getErrorMessage(error);

      // Extract error name/type for better detection
      const errorName =
        error instanceof Error
          ? error.name
          : error &&
              typeof error === 'object' &&
              'name' in error &&
              typeof error.name === 'string'
            ? error.name
            : '';

      // Check both error name/type AND message for comprehensive detection
      const isQuotaError =
        errorName.includes('ThrottlingException') ||
        errorName.includes('ServiceQuotaExceededException') ||
        errorName.includes('TooManyRequestsException') ||
        errorMessage.includes('ThrottlingException') ||
        errorMessage.includes('ServiceQuotaExceededException') ||
        errorMessage.includes('TooManyRequestsException') ||
        errorMessage.includes('Too many requests') || // AWS Bedrock throttling message
        errorMessage.includes('rate_limit_exceeded') ||
        errorMessage.includes('insufficient_quota');

      if (isQuotaError && config.fallbackLlm && config.llmProxyService) {
        logger.warn(
          `${config.agentName} quota exceeded, attempting fallback provider...`,
        );

        try {
          // Notify about quota error and get fallback decision
          const quotaResult = (
            config.llmProxyService as {
              handleQuotaError: (
                error: unknown,
                provider: string,
                context?: { userId?: string; taskId?: string },
              ) => { shouldFallback: boolean; fallbackProvider: string | null };
            }
          ).handleQuotaError(error, config.provider || 'unknown', {
            userId: state.context?.userId as string | undefined,
            taskId: state.context?.taskId as string | undefined,
          });

          if (quotaResult.shouldFallback) {
            // Emit FALLBACK_ACTIVE event
            quotaEventEmitter.emitQuotaEvent({
              type: 'FALLBACK_ACTIVE',
              agentName: config.agentName,
              provider: config.provider,
              fallbackProvider: quotaResult.fallbackProvider || undefined,
              message: `Service issue detected. Switching to backup system...`,
              sessionId: state.context?.sessionId as string | undefined,
              taskId: state.context?.taskId as string | undefined,
            });

            // Bind tools to fallback LLM if needed
            const fallbackLlmToUse =
              config.tools && config.tools.length > 0
                ? (
                    config.fallbackLlm as BaseChatModel & {
                      bindTools: (tools: unknown[]) => BaseChatModel;
                    }
                  ).bindTools(config.tools)
                : config.fallbackLlm;

            // The fallback may be another provider: prepare the messages for
            // it, not the primary (a Bedrock cache point would fail on
            // Gemini). An unknown fallback gets the plain system string.
            const fallbackProvider = quotaResult.fallbackProvider ?? undefined;
            const fallbackMessages = addPromptCachePoint(
              filterMessagesForProvider(messages, fallbackProvider),
              fallbackProvider,
              (config.fallbackLlm as { model?: string }).model,
            );

            // Retry with fallback LLM
            response = (await invokeWithRetry(
              // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
              fallbackLlmToUse as unknown as Runnable,
              fallbackMessages,
              logger,
              3, // Fewer attempts for fallback
              abortSignal,
              undefined, // No quota callback for fallback
              config.agentName, // Pass agent name for UI notifications
              state.context?.sessionId as string | undefined, // Pass session ID
              state.context?.taskId as string | undefined, // Pass task ID
            )) as AIMessage | null;

            usedFallback = true;
            logger.log(
              `${config.agentName} successfully used fallback provider: ${quotaResult.fallbackProvider || 'unknown'}`,
            );

            // Emit FALLBACK_SUCCESS event
            quotaEventEmitter.emitQuotaEvent({
              type: 'FALLBACK_SUCCESS',
              agentName: config.agentName,
              fallbackProvider: quotaResult.fallbackProvider || undefined,
              message: 'Connected successfully. Processing your request...',
              sessionId: state.context?.sessionId as string | undefined,
              taskId: state.context?.taskId as string | undefined,
            });
          } else {
            throw error; // No fallback available
          }
        } catch (fallbackError: unknown) {
          logger.error(
            `${config.agentName} fallback also failed: ${getErrorMessage(fallbackError)}`,
          );
          throw fallbackError;
        }
      } else {
        // Not a quota error or no fallback available
        throw error;
      }
    }

    // Handle empty responses by routing to __end__
    if (!response) {
      logger.warn(
        `${config.agentName} received empty response - routing to __end__`,
      );
      return {
        messages: [],
        routing: {
          ...state.routing,
          next_agent: '__end__',
          reasoning: 'LLM returned empty response',
        },
      };
    }

    // Log if fallback was used
    if (usedFallback) {
      logger.log(
        `${config.agentName} completed request using fallback provider`,
      );
    }

    // A tool call written as text, or with broken arguments, becomes one the
    // tool node can answer
    const recoveredResponse = normalizeToolCalls(response, config.tools);
    if (recoveredResponse !== response) {
      logger.warn(
        `${config.agentName} made a tool call that could not run as sent - recovered it for the tool node`,
      );
      response = recoveredResponse;
    }

    // Extract text content from structured response (handles Google Gemini format)
    const fullResponse = extractTextContent(response.content);

    logger.debug(`Full LLM response: ${fullResponse}`);

    // Check if response includes tool calls
    const hasToolCalls = hasAnyToolCalls(response);

    if (hasToolCalls) {
      logger.debug(
        'Tool calls detected in response - will route to tools node',
      );
    }

    // Wrap response with agent name for attribution in conversation history
    // This helps coordinators/supervisors track which agent said what
    // IMPORTANT: Preserve all metadata (usage_metadata, response_metadata) for billing

    const namedResponse = new AIMessage({
      content: response.content,
      additional_kwargs: response.additional_kwargs,
      response_metadata: response.response_metadata,
      tool_calls: response.tool_calls,
      usage_metadata: response.usage_metadata,
      id: response.id,
      name: config.agentName,
    });

    // Return state update with messages
    // Clear routing decision fields to force fresh routing (tools node will set these)
    // Conditional edge will handle routing based on tool calls or routing state
    return {
      messages: [namedResponse],
      routing: {
        ...state.routing,
        next_agent: undefined,
        reasoning: undefined,
      },
    };
  } catch (error) {
    // Check if this is an interrupt exception (which is expected behavior)
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const isInterrupt =
      error &&
      typeof error === 'object' &&
      ('interrupts' in error ||
        ('name' in error &&
          (error as { name: string }).name === 'NodeInterrupt'));

    if (isInterrupt) {
      logger.debug('Interrupt detected - propagating to LangGraph');
      throw error;
    }

    const errorMessage = getErrorMessage(error);
    logger.error(`Error in ${config.agentName} agent node:`, errorMessage);
    throw new InternalServerErrorException(errorMessage);
  }
}

/**
 * Conditional edge logic for routing after agent execution
 * Checks tool calls first, then routing state, defaults to END
 *
 * @param state - Current agent state
 * @param logger - Logger service for debugging
 * @returns Next node to route to: 'tools', routing target, or END symbol
 */
export function routeAfterAgent(
  state: AgentState,
  logger: LoggerService,
): string | symbol {
  try {
    // Get last message from agent
    const lastMessage = state.messages[state.messages.length - 1];

    // Check for tool calls first
    if (hasAnyToolCalls(lastMessage)) {
      logger.debug('Routing to tools node - tool calls detected');
      return 'tools';
    }

    // Check routing state
    const nextNode = state.routing?.next_agent;
    if (nextNode) {
      if (nextNode === '__end__') {
        logger.debug('Routing to END - routing state indicates completion');
        return END;
      }
      logger.debug(`Routing to ${String(nextNode)} - from routing state`);
      return nextNode;
    }

    // Default to END
    logger.debug('Routing to END - no tool calls or routing decision');
    return END;
  } catch (error) {
    // On error, default to END to prevent graph failure
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    logger.error('Error in conditional edge logic, defaulting to END:', error);
    return END;
  }
}
