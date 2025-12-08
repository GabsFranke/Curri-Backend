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
): Promise<AIMessage | AIMessageChunk> {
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
        return response;
      }

      logger.warn(
        `LLM invocation attempt ${attempt} of ${maxAttempts} returned an empty response. Retrying...`,
      );
    } catch (error) {
      // Check if this is an abort error - if so, stop retrying immediately
      const errorMessage = getErrorMessage(error);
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

      logger.warn(
        `LLM invocation attempt ${attempt} of ${maxAttempts} failed: ${errorMessage}. Retrying...`,
      );
    }
  }

  const errorMsg = `LLM invocation failed after ${maxAttempts} attempts`;
  logger.error(errorMsg);
  throw new Error(errorMsg);
}
