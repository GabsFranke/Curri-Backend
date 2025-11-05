import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
} from '@langchain/core/messages';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from '../../logger/logger.service';
import { getErrorMessage } from '../../common/utils/error.utils';
import { AgentState } from '../types/agent-state';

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
        .invoke(stateOrMessages, { timeout: 300_000 });

      const hasContent =
        response.content &&
        (Array.isArray(response.content) ? response.content.length > 0 : true);
      const hasToolCalls =
        (response.tool_calls && response.tool_calls.length > 0) ||
        (response.additional_kwargs?.tool_calls &&
          response.additional_kwargs.tool_calls.length > 0);

      if (hasContent || hasToolCalls) {
        return response;
      }

      logger.warn(
        `LLM invocation attempt ${attempt} of ${maxAttempts} returned an empty response. Retrying...`,
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      logger.warn(
        `LLM invocation attempt ${attempt} of ${maxAttempts} failed: ${errorMessage}. Retrying...`,
      );
    }
  }

  logger.error(
    `LLM invocation failed after ${maxAttempts} attempts. Returning a fallback message.`,
  );
  return new AIMessage({
    content:
      "I'm having trouble connecting to the AI service right now. Please try again in a few moments.",
  });
}
