import { BaseMessage, AIMessage, HumanMessage } from '@langchain/core/messages';

/**
 * Filters messages to remove properties unsupported by specific LLM providers.
 *
 * Google Gemini doesn't support the `name` parameter on messages, which LangGraph
 * automatically adds when using Command objects or when we manually set it for attribution.
 *
 * This utility removes the `name` property from messages before sending to the LLM,
 * while preserving all other metadata (usage_metadata, response_metadata, etc.)
 *
 * @param messages - Array of messages to filter
 * @param provider - LLM provider name (e.g., 'google', 'openai', 'anthropic')
 * @returns Filtered messages safe for the provider
 */
export function filterMessagesForProvider(
  messages: BaseMessage[],
  provider?: string,
): BaseMessage[] {
  // Only filter for Google/Gemini providers
  if (!provider) {
    return messages;
  }

  const providerLower = provider.toLowerCase();
  const isGoogleProvider =
    providerLower.includes('google') || providerLower.includes('gemini');

  if (!isGoogleProvider) {
    return messages;
  }

  return messages.map((message) => {
    // If message doesn't have a name property, return as-is
    if (!('name' in message) || !message.name) {
      return message;
    }

    // Create a new message without the name property
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { name, ...messageWithoutName } = message as unknown as Record<
      string,
      unknown
    >;

    // Reconstruct the message based on its type
    if (message instanceof AIMessage) {
      return new AIMessage({
        ...(messageWithoutName as unknown as Record<string, unknown>),
        content: message.content as string,
        additional_kwargs: message.additional_kwargs,
        response_metadata: message.response_metadata,
        tool_calls: message.tool_calls,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        usage_metadata: message.usage_metadata,
        id: message.id,
      });
    }

    if (message instanceof HumanMessage) {
      return new HumanMessage({
        ...(messageWithoutName as unknown as Record<string, unknown>),
        content: message.content as string,
        additional_kwargs: message.additional_kwargs,
        id: message.id,
      });
    }

    // For other message types, return as-is (SystemMessage, ToolMessage, etc.)
    return message;
  });
}
