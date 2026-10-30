import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
  HumanMessage,
} from '@langchain/core/messages';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from '../../logger/logger.service';
import { getErrorMessage } from '../../common/utils/error.utils';
import { AgentState } from '../types/agent-state';
import { detectToolCalls } from './tool-call-detection.util';
import { quotaEventEmitter } from './quota-event-emitter';

export class QuotaExceededError extends Error {
  constructor(
    public provider: string,
    public fallbackProvider: string | null,
    message: string,
  ) {
    super(message);
    this.name = 'QuotaExceededError';
  }
}

function endsWithToolResult(stateOrMessages: AgentState | BaseMessage[]) {
  const messages = Array.isArray(stateOrMessages)
    ? stateOrMessages
    : stateOrMessages.messages;
  return messages?.[messages.length - 1]?.getType() === 'tool';
}

/**
 * Newer Claude models (Haiku and others on Bedrock) refuse a conversation
 * that ends with an assistant message ("does not support assistant message
 * prefill"). When it does, add a user turn for this call only; the state
 * itself is not changed.
 */
export function endWithUserTurn<T extends AgentState | BaseMessage[]>(
  stateOrMessages: T,
): T {
  const messages: BaseMessage[] = Array.isArray(stateOrMessages)
    ? stateOrMessages
    : stateOrMessages.messages;
  if (messages?.[messages.length - 1]?.getType() !== 'ai') {
    return stateOrMessages;
  }
  const withTurn = [...messages, new HumanMessage('Continue.')];
  return (
    Array.isArray(stateOrMessages)
      ? withTurn
      : { ...stateOrMessages, messages: withTurn }
  ) as T;
}

export async function invokeWithRetry(
  agentRunnable: Runnable<
    AgentState | BaseMessage[],
    AIMessage | AIMessageChunk
  >,
  stateOrMessages: AgentState | BaseMessage[],
  logger: LoggerService,
  maxAttempts = 5,
  signal?: AbortSignal,
  onQuotaError?: (error: QuotaExceededError) => void,
  agentName?: string, // Optional agent name for UI notifications
  sessionId?: string, // Optional session ID for event filtering
  taskId?: string, // Optional task ID for event filtering
): Promise<AIMessage | AIMessageChunk | null> {
  let quotaErrorCount = 0;
  const maxQuotaRetries = 3; // Try 3 times with backoff before triggering fallback
  let askedAgainAfterEmptyReply = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // Check if abort signal is triggered before attempting LLM call
    if (signal?.aborted) {
      const abortReason =
        typeof signal.reason === 'string' ? signal.reason : 'UNKNOWN';
      logger.debug(
        `LLM invocation cancelled before attempt ${attempt} (reason: ${abortReason})`,
      );
      throw new Error(`Agent stream failed: ${abortReason}`);
    }

    try {
      const response = await agentRunnable
        .withListeners({
          onStart: () => {
            logger.debug(
              `LLM invocation attempt ${attempt} of ${maxAttempts}...`,
            );
          },
          onError: (run) => {
            const errorMessage = getErrorMessage(run.error);
            logger.error(`LLM invocation error: ${errorMessage}`);
          },
        })
        .invoke(endWithUserTurn(stateOrMessages), {
          timeout: 120_000,
          ...(signal && { signal }),
        });

      // Use unified detection to check all formats (OpenAI, Anthropic, Chutes)
      const detection = detectToolCalls(response);
      const hasContent = detection.hasTextContent;
      const hasToolCalls = detection.hasToolCalls;
      // A tool call with broken arguments is recovered by the agent node
      const hasBrokenToolCalls = (response.invalid_tool_calls?.length ?? 0) > 0;

      if (hasContent || hasToolCalls || hasBrokenToolCalls) {
        return response;
      }

      // An empty reply to a tool result would end the turn with the agent's
      // task half done: ask once more before giving up
      if (
        !askedAgainAfterEmptyReply &&
        attempt < maxAttempts &&
        endsWithToolResult(stateOrMessages)
      ) {
        askedAgainAfterEmptyReply = true;
        logger.warn(
          `LLM invocation returned an empty response to a tool result on attempt ${attempt} - asking again`,
        );
        continue;
      }

      // Empty response detected - return null immediately to signal end
      logger.warn(
        `LLM invocation returned an empty response on attempt ${attempt} - routing to __end__`,
      );
      return null;
    } catch (error: unknown) {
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

      // Check if this is a quota error that should trigger fallback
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

      if (isQuotaError) {
        quotaErrorCount++;

        // Extract session and task IDs from parameters (preferred) or state
        const extractedSessionId =
          sessionId ||
          (Array.isArray(stateOrMessages)
            ? undefined
            : (stateOrMessages.context?.sessionId as string | undefined));
        const extractedTaskId =
          taskId ||
          (Array.isArray(stateOrMessages)
            ? undefined
            : (stateOrMessages.context?.taskId as string | undefined));

        // If we haven't exceeded quota retry limit, wait and retry with backoff
        if (quotaErrorCount <= maxQuotaRetries && attempt < maxAttempts) {
          // Linear backoff for rate limits: 15s, 30s, 45s
          // With 2 RPM limit, we need ~30s between requests
          const backoffMs = 15000 * quotaErrorCount;

          logger.warn(
            `Quota/rate limit error detected on attempt ${attempt} (quota error ${quotaErrorCount}/${maxQuotaRetries}): ${errorMessage}. Retrying with ${backoffMs / 1000}s backoff...`,
          );

          // Emit QUOTA_WARNING event
          if (agentName) {
            logger.debug(
              `Emitting QUOTA_WARNING event for ${agentName} (session: ${extractedSessionId}, task: ${extractedTaskId})`,
            );
            quotaEventEmitter.emitQuotaEvent({
              type: 'QUOTA_WARNING',
              agentName,
              message: `Experiencing high demand. Please wait...`,
              retryDelay: backoffMs,
              sessionId: extractedSessionId,
              taskId: extractedTaskId,
            });
          }

          // Wait before retrying
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
          continue; // Retry with same provider
        }

        // Exceeded quota retry limit - trigger fallback
        logger.warn(
          `Quota/rate limit error persists after ${quotaErrorCount} attempts: ${errorMessage}. Triggering fallback...`,
        );

        // If callback provided, notify about quota error
        if (onQuotaError) {
          const quotaError = new QuotaExceededError(
            'unknown', // Provider will be determined by caller
            null,
            errorMessage,
          );
          onQuotaError(quotaError);
        }

        // Don't retry quota errors - let them bubble up for fallback handling
        throw error;
      }

      // Check if this is an abort error
      const isAbortErrorByName =
        error !== null &&
        typeof error === 'object' &&
        'name' in error &&
        (error as { name: string }).name === 'AbortError';

      // Check if error message indicates user cancellation
      const isUserCancellation =
        errorMessage.includes('USER_CANCELLED') ||
        errorMessage.includes('Agent stream failed: USER_CANCELLED');

      // Handle abort errors
      if (isAbortErrorByName || isUserCancellation) {
        const isIntentionalAbort =
          signal?.aborted === true || isUserCancellation;

        if (isIntentionalAbort) {
          // Intentional abort from our controller - stop immediately
          const abortReason =
            signal && typeof signal.reason === 'string'
              ? signal.reason
              : isUserCancellation
                ? 'USER_CANCELLED'
                : 'UNKNOWN';

          if (abortReason === 'USER_CANCELLED') {
            logger.debug(
              'LLM invocation aborted by user - stopping retry attempts',
            );
          } else if (abortReason === 'TIMEOUT') {
            logger.warn(
              'LLM invocation aborted due to timeout - stopping retry attempts',
            );
          } else if (abortReason === 'INSUFFICIENT_FUNDS') {
            logger.warn(
              'LLM invocation aborted due to insufficient funds - stopping retry attempts',
            );
          } else {
            logger.warn(
              `LLM invocation aborted (reason: ${abortReason}) - stopping retry attempts`,
            );
          }
          throw error;
        } else if (isAbortErrorByName) {
          // AbortError but signal is not aborted - likely a network/LLM provider error
          logger.warn(
            `LLM provider returned AbortError (likely network issue), will retry. Attempt ${attempt} of ${maxAttempts}`,
          );
        }
      }

      // For all other errors, log and continue to next attempt
      if (attempt < maxAttempts) {
        logger.warn(
          `LLM invocation attempt ${attempt} of ${maxAttempts} failed: ${errorMessage}. Retrying...`,
        );
      } else {
        logger.error(
          `LLM invocation attempt ${attempt} of ${maxAttempts} failed: ${errorMessage}. No more retries.`,
        );
        throw error;
      }
    }
  }

  // All attempts exhausted with empty responses - return null to signal end
  logger.warn(
    `LLM returned empty responses after ${maxAttempts} attempts - will route to __end__`,
  );
  return null;
}
