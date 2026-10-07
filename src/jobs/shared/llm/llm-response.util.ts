/**
 * Flatten a LangChain message content payload into plain text.
 *
 * Content is a string for most providers but an array of typed blocks for
 * others (Anthropic, Bedrock Converse), so both shapes are handled. Blocks
 * without a string `text` (tool calls, images) contribute nothing.
 *
 * @param content - `response.content` of a chat model reply
 */
export function readResponseText(content: unknown): string {
  if (typeof content === 'string') return content;

  if (Array.isArray(content)) {
    return content
      .map((block: unknown) => {
        if (typeof block === 'string') return block;
        if (block && typeof block === 'object' && 'text' in block) {
          const text = (block as { text: unknown }).text;
          return typeof text === 'string' ? text : '';
        }
        return '';
      })
      .join('');
  }

  return '';
}
