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

/**
 * The index of the `}` closing the `{` at `start`, or -1 when the text ends
 * first. Braces inside JSON strings (escapes included) are not counted.
 */
function closingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
    } else if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * The first complete JSON object of a model reply, parsed: from a `{` to
 * its matching `}` (braces inside strings ignored), so a code fence or text
 * before or after the object is ignored. A braced span that is not valid
 * JSON (a stray `{...}` in a sentence) is skipped whole. Undefined when the
 * reply holds no complete object, a truncated one included.
 */
export function readFirstJsonObject(
  text: string,
): Record<string, unknown> | undefined {
  let start = text.indexOf('{');
  while (start >= 0) {
    const end = closingBrace(text, start);
    if (end < 0) {
      // Every later `{` is inside this unclosed one.
      return undefined;
    }
    try {
      return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      start = text.indexOf('{', end + 1);
    }
  }
  return undefined;
}
