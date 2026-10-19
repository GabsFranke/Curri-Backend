import { BaseMessage, SystemMessage } from '@langchain/core/messages';

/**
 * Marks the static part of the merged system prompt as a cache prefix for
 * Claude on Amazon Bedrock.
 *
 * buildAgentMessages merges the static agent prompt and the per-call context
 * into one string and records the static prompt's length in
 * `additional_kwargs.static_prompt_length`. For Claude on Bedrock the merged
 * message becomes three Converse system blocks: the static prompt, a cache
 * point, and the rest. The static prompt is the same for every user and every
 * tool-loop iteration, so later calls read it (and the tool definitions ahead
 * of it) from Bedrock's prompt cache. The rest keeps its leading separator, so
 * the model reads the same text as before.
 *
 * Only a Claude model on Bedrock gets the split: provider `bedrock` and a
 * model id containing `anthropic.claude` (`us.anthropic.claude-*`,
 * `anthropic.claude-*`). Every other provider, `bedrock-glm` included (its GLM
 * models take no cache points), every other Bedrock model, and an unknown
 * model id get the messages unchanged.
 *
 * @param messages - Messages built by buildAgentMessages
 * @param provider - LLM provider id (e.g. 'bedrock', 'gemini', 'openai')
 * @param modelId - Model id of the LLM the messages are sent to
 * @returns The messages, with the merged system message split for Claude on
 * Bedrock
 */
export function addPromptCachePoint(
  messages: BaseMessage[],
  provider?: string,
  modelId?: string,
): BaseMessage[] {
  if (provider !== 'bedrock' || !modelId?.includes('anthropic.claude')) {
    return messages;
  }

  return messages.map((message) => {
    if (!SystemMessage.isInstance(message)) return message;

    const content = message.content;
    const staticLength = (
      message.additional_kwargs as { static_prompt_length?: unknown }
    ).static_prompt_length;
    if (
      typeof content !== 'string' ||
      typeof staticLength !== 'number' ||
      staticLength <= 0 ||
      staticLength > content.length
    ) {
      return message;
    }

    const staticPrompt = content.slice(0, staticLength);
    const dynamicContext = content.slice(staticLength);

    return new SystemMessage({
      content: [
        { type: 'text', text: staticPrompt },
        // ChatBedrockConverse turns this into a Converse cachePoint block.
        { type: 'cache_point', cachePoint: { type: 'default' } },
        ...(dynamicContext ? [{ type: 'text', text: dynamicContext }] : []),
      ],
      additional_kwargs: message.additional_kwargs,
      id: message.id,
    });
  });
}
