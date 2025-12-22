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
        .invoke(stateOrMessages, { timeout: 120_000 });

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

      // If we have an AbortError, check if it's from our controller or a network issue
      if (isAbortErrorByName) {
        // Check if our abort controller's signal is aborted
        // This is the most reliable way to detect intentional aborts
        const isIntentionalAbort = signal?.aborted === true;

        if (isIntentionalAbort) {
          // This is an intentional abort from our controller - stop immediately
          const abortReason =
            signal && typeof signal.reason === 'string'
              ? signal.reason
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
          throw error; // Propagate abort error immediately
        } else {
          // AbortError but signal is not aborted - likely a network/LLM provider error
          // This can happen when the LLM provider's connection is interrupted
          logger.warn(
            `LLM provider returned AbortError (likely network issue), will retry. Attempt ${attempt} of ${maxAttempts}`,
          );
          // Continue to retry logic below
        }
      }

      // Check if this is the Gemini "reading 'reduce'" bug
      const isGeminiReduceBug =
        errorMessage.includes("reading 'reduce'") ||
        errorMessage.includes('Cannot read properties of undefined');

      if (isGeminiReduceBug) {
        geminiReduceErrorCount++;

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
        await new Promise((resolve) => setTimeout(resolve, backoffMs));

        // Don't count this against maxAttempts - keep retrying
        attempt--;
        continue;
      }

      // For other errors, log and retry normally
      logger.warn(
        `LLM invocation attempt ${attempt} of ${maxAttempts} failed: ${errorMessage}. Retrying...`,
      );
    }
  }

  const errorMsg = `LLM invocation failed after ${maxAttempts} attempts`;
  logger.error(errorMsg);
  throw new Error(errorMsg);
}
