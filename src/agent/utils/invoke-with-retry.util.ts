import { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import { Runnable, RunnableLambda } from '@langchain/core/runnables';
import { LoggerService } from '../../logger/logger.service';
import { getErrorMessage } from '../../common/utils/error.utils';
import { AgentState } from '../types/agent-state';

export async function invokeWithRetry(
  agentRunnable: Runnable<AgentState, AIMessage | AIMessageChunk>,
  state: AgentState,
  logger: LoggerService,
  maxAttempts = 6,
): Promise<AIMessage | AIMessageChunk> {
  const onFailedAttempt = (error: Error) => {
    logger.warn(
      `Attempt failed with error: ${getErrorMessage(error)}. Retrying...`,
    );
  };

  // This function will invoke the agent and check for a valid response.
  // If the response is empty, it throws an error to trigger the retry.
  const invokeAndCheck = async (state: AgentState) => {
    const response = await agentRunnable.invoke(state);
    const hasContent =
      response.content &&
      (Array.isArray(response.content) ? response.content.length > 0 : true);
    const hasToolCalls =
      (response.tool_calls && response.tool_calls.length > 0) ||
      (response.additional_kwargs?.tool_calls &&
        response.additional_kwargs.tool_calls.length > 0);

    if (hasContent || hasToolCalls) {
      return response;
    } else {
      logger.warn('LLM returned a valid but empty response. Retrying...');
      // We throw an error to trigger the retry mechanism for empty responses
      throw new Error('Empty response from LLM');
    }
  };

  // We create a new Runnable from our invokeAndCheck function
  const runnableWithCheck = new RunnableLambda({
    func: invokeAndCheck,
  });

  // We apply the retry logic to our new runnable
  const retryingRunnable = runnableWithCheck.withRetry({
    stopAfterAttempt: maxAttempts,
    onFailedAttempt,
  });

  try {
    // We invoke the runnable with retry logic
    return await retryingRunnable.invoke(state);
  } catch (error) {
    logger.error(
      `LLM invocation failed after ${maxAttempts} attempts: ${getErrorMessage(
        error,
      )}. Sending fallback message.`,
    );
    return new AIMessage({
      content:
        "I'm having trouble connecting to the AI service right now. Please try again in a few moments.",
    });
  }
}
