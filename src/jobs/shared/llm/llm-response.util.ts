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
 * Whether the `{` at `index` can start a JSON object: the next character
 * that is not whitespace is `"` or `}`. A `{` in prose ("{ as asked",
 * "{think") cannot.
 */
function startsJsonObject(text: string, index: number): boolean {
  let i = index + 1;
  while (i < text.length && ' \t\r\n'.includes(text[i])) {
    i += 1;
  }
  return text[i] === '"' || text[i] === '}';
}

/**
 * Most starts that never close ({@link firstObjectIn}) scanned before
 * giving up: each scan runs to the end of the text, so the bound keeps the
 * work linear in the reply length.
 */
const MAX_UNCLOSED_STARTS = 8;

/**
 * The first complete JSON object in `text`. A `{` that cannot start one is
 * skipped; a start with no matching `}` (a stray `{"` in prose, or a
 * truncated object) moves on to the next `{`, at most
 * {@link MAX_UNCLOSED_STARTS} times; a matched span that is not valid JSON
 * is skipped whole.
 */
function firstObjectIn(text: string): Record<string, unknown> | undefined {
  let unclosed = 0;
  let from = 0;
  for (
    let start = text.indexOf('{');
    start >= 0;
    start = text.indexOf('{', from)
  ) {
    from = start + 1;
    if (!startsJsonObject(text, start)) {
      continue;
    }
    const end = closingBrace(text, start);
    if (end < 0) {
      unclosed += 1;
      if (unclosed >= MAX_UNCLOSED_STARTS) {
        return undefined;
      }
      continue;
    }
    try {
      return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      from = end + 1;
    }
  }
  return undefined;
}

/**
 * The first complete JSON object of a model reply, parsed: from a `{` to
 * its matching `}` (braces inside strings ignored), so text before or after
 * the object is ignored. The first code fence is read first, then the
 * whole reply ({@link firstObjectIn}: a stray `{` or quote in prose before
 * the object is passed over). Undefined when the reply holds no complete
 * object.
 */
export function readFirstJsonObject(
  text: string,
): Record<string, unknown> | undefined {
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  return (fence ? firstObjectIn(fence[1]) : undefined) ?? firstObjectIn(text);
}
