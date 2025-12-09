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
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      // Check if this is an abort error - if so, stop retrying immediately
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const isAbortError =
        errorMessage.includes('AbortError') ||
        errorMessage.includes('aborted') ||
        (error &&
          typeof error === 'object' &&
          'name' in error &&
          (error as { name: string }).name === 'AbortError');

      if (isAbortError) {
        logger.debug(
          'LLM invocation aborted by user - stopping retry attempts',
        );
        throw error; // Propagate abort error immediately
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
