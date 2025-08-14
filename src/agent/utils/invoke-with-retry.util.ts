import { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from '../../logger/logger.service';
import { AgentState } from '../types/agent-state';

export async function invokeWithRetry(
  agentRunnable: Runnable<AgentState, AIMessage | AIMessageChunk>,
  state: AgentState,
  logger: LoggerService,
  maxAttempts = 6, // 1 initial + 5 retries
): Promise<AIMessage | AIMessageChunk> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const response = await agentRunnable.invoke(state);

    const hasContent =
      response.content &&
      (Array.isArray(response.content) ? response.content.length > 0 : true);

    const hasToolCalls = response.tool_calls && response.tool_calls.length > 0;

    if (hasContent || hasToolCalls) {
      // Valid response, return it
      return response;
    }

    if (attempt < maxAttempts) {
      logger.warn(
        `Empty response from LLM on attempt ${attempt} of ${maxAttempts}. Retrying...`,
      );
    }
  }

  logger.error(
    'LLM returned empty response after max retries. Sending fallback message.',
  );
  return new AIMessage({
    content:
      "I'm having trouble connecting to the AI service right now. Please try again in a few moments.",
  });
}
