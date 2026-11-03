import { AIMessage, BaseMessage } from '@langchain/core/messages';

const isReasoningBlock = (block: unknown): block is Record<string, unknown> =>
  !!block &&
  typeof block === 'object' &&
  ['reasoning', 'thinking'].includes(
    String((block as { type?: unknown }).type),
  );

/**
 * Removes the reasoning blocks that carry no signature from Curri's replies
 * before they are sent back to the model.
 *
 * Claude rejects a thinking block without its signature ("thinking.signature:
 * Field required"). Bedrock streams the signature, but the LangGraph v3 stream
 * rebuilds each reply from typed deltas that keep only the reasoning text
 * (`@langchain/core` 1.3.2, `language_models/compat.js`), so the replies in
 * the history have none. `@langchain/aws` already drops reasoning blocks with
 * empty text, which is what hidden thinking produces; this drops the ones with
 * text too, so shown thinking is sent back the same way. A block that keeps
 * its signature is sent as is.
 */
export function dropUnsignedReasoning(messages: BaseMessage[]): BaseMessage[] {
  return messages.map((message) => {
    if (!AIMessage.isInstance(message) || !Array.isArray(message.content)) {
      return message;
    }
    const content = message.content.filter(
      (block) =>
        !isReasoningBlock(block) || typeof block.signature === 'string',
    );
    if (content.length === message.content.length) {
      return message;
    }
    return new AIMessage({
      content,
      id: message.id,
      name: message.name,
      tool_calls: message.tool_calls,
      invalid_tool_calls: message.invalid_tool_calls,
      additional_kwargs: message.additional_kwargs,
      response_metadata: message.response_metadata,
      usage_metadata: message.usage_metadata,
    });
  });
}
