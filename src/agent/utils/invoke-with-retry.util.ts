import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
} from '@langchain/core/messages';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from '../../logger/logger.service';
import { getErrorMessage } from '../../common/utils/error.utils';
import { AgentState } from '../types/agent-state';
import { detectToolCalls } from './tool-call-detection.util';

/**
 * Custom error for when LLM returns empty responses after initial retries
 * This signals that we should remind the agent to use route_to tool
 */
export class EmptyLLMResponseError extends Error {
  constructor(attempts: number) {
    super(
      `LLM returned empty responses after ${attempts} attempts - needs routing reminder`,
    );
    this.name = 'EmptyLLMResponseError';
  }
}

export async function invokeWithRetry(
  agentRunnable: Runnable<
    AgentState | BaseMessage[],
    AIMessage | AIMessageChunk
  >,
  stateOrMessages: AgentState | BaseMessage[],
  logger: LoggerService,
  maxAttempts = 5,
  maxGeminiReduceRetries = 25, // Separate limit for Gemini bug retries
  signal?: AbortSignal, // Optional abort signal to check if abort is from our controller
): Promise<AIMessage | AIMessageChunk> {
  let geminiReduceErrorCount = 0;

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
        .invoke(stateOrMessages, {
          timeout: 120_000,
          ...(signal && { signal }), // Pass abort signal if available
        });

      // Use unified detection to check all formats (OpenAI, Anthropic, Gemini, Chutes)
      const detection = detectToolCalls(response);
      const hasContent = detection.hasTextContent;
      const hasToolCalls = detection.hasToolCalls;

      if (hasContent || hasToolCalls) {
        // Log if we had to retry due to Gemini bug
        if (geminiReduceErrorCount > 0) {
          logger.warn(
            `✓ LLM invocation succeeded after ${geminiReduceErrorCount} Gemini reduce error(s)`,
          );
        }
        return response;
      }

      logger.warn(
        `LLM invocation attempt ${attempt} of ${maxAttempts} returned an empty response. Retrying...`,
      );
    } catch (error: unknown) {
      const errorMessage = getErrorMessage(error);

      // Check if this is an abort error
      const isAbortErrorByName =
        error !== null &&
        typeof error === 'object' &&
        'name' in error &&
        (error as { name: string }).name === 'AbortError';

      // Check if error message indicates user cancellation
      const errorMsg = getErrorMessage(error);
      const isUserCancellation =
        errorMsg.includes('USER_CANCELLED') ||
        errorMsg.includes('Agent stream failed: USER_CANCELLED');

      // If we have an AbortError, check if it's from our controller or a network issue
      if (isAbortErrorByName || isUserCancellation) {
        // Check if our abort controller's signal is aborted
        // This is the most reliable way to detect intentional aborts
        const isIntentionalAbort =
          signal?.aborted === true || isUserCancellation;

        if (isIntentionalAbort) {
          // This is an intentional abort from our controller - stop immediately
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
          throw error; // Propagate abort error immediately without retry logs
        } else if (isAbortErrorByName) {
          // AbortError but signal is not aborted - likely a network/LLM provider error
          // This can happen when the LLM provider's connection is interrupted
          logger.warn(
            `LLM provider returned AbortError (likely network issue), will retry. Attempt ${attempt} of ${maxAttempts}`,
          );
          logger.warn(
            `LLM invocation attempt ${attempt} of ${maxAttempts} failed: ${errorMessage}. Retrying...`,
          );
          // Continue to next attempt
          continue;
        }
      }

      // Check if this is the Gemini "reading 'reduce'" bug
      const isGeminiReduceBug =
        errorMessage.includes("reading 'reduce'") ||
        errorMessage.includes('Cannot read properties of undefined');

      if (isGeminiReduceBug) {
        geminiReduceErrorCount++;

        // CRITICAL: Check if abort signal is set before retrying Gemini bug
        // This prevents retrying when user has cancelled
        if (signal?.aborted) {
          const abortReason =
            typeof signal.reason === 'string' ? signal.reason : 'UNKNOWN';
          logger.debug(
            `LLM invocation cancelled during Gemini bug - not retrying (reason: ${abortReason})`,
          );
          throw new Error(`Agent stream failed: ${abortReason}`);
        }

        if (geminiReduceErrorCount > maxGeminiReduceRetries) {
          logger.error(
            `❌ Gemini reduce bug persisted after ${maxGeminiReduceRetries} retries. Giving up.`,
          );
          throw new Error(
            `Gemini reduce bug persisted after ${maxGeminiReduceRetries} retries: ${errorMessage}`,
          );
        }

        logger.warn(
          `⚠️ Gemini reduce bug detected (occurrence #${geminiReduceErrorCount}/${maxGeminiReduceRetries}). Retrying with backoff...`,
        );

        // Exponential backoff: 50ms, 100ms, 150ms, 200ms, etc.
        const backoffMs = Math.min(50 * geminiReduceErrorCount, 500);

        // Check for cancellation during backoff
        if (signal?.aborted) {
          const abortReason =
            typeof signal.reason === 'string' ? signal.reason : 'UNKNOWN';
          logger.debug(
            `LLM invocation cancelled during Gemini retry backoff (reason: ${abortReason})`,
          );
          throw new Error(`Agent stream failed: ${abortReason}`);
        }

        await new Promise((resolve) => setTimeout(resolve, backoffMs));

        // Check again after backoff
        if (signal?.aborted) {
          const abortReason =
            typeof signal.reason === 'string' ? signal.reason : 'UNKNOWN';
          logger.debug(
            `LLM invocation cancelled after Gemini retry backoff (reason: ${abortReason})`,
          );
          throw new Error(`Agent stream failed: ${abortReason}`);
        }

        // Don't count this against maxAttempts - keep retrying
        attempt--;
        continue;
      }

      // For other errors, log and retry normally
      logger.warn(
        `LLM invocation attempt ${attempt} of ${maxAttempts} failed: ${errorMessage}. Retrying...`,
      );
    }

    // If we get here, the attempt failed but wasn't an abort - continue to next attempt
  }

  // All attempts exhausted with empty responses - throw recoverable error
  // This will trigger a routing reminder in the agent node
  logger.warn(
    `LLM returned empty responses after ${maxAttempts} attempts - will remind agent to use route_to`,
  );
  throw new EmptyLLMResponseError(maxAttempts);
}
