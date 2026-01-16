/**
 * Utility functions for filtering and cleaning LLM-generated content
 */

export interface LLMContentItem {
  type: string;
  text?: string;
  functionCall?: unknown;
  [key: string]: unknown;
}

/**
 * Remove LLM internal reasoning tags from content
 *
 * Some LLMs use XML-style tags like <think>, <reasoning>, etc. to show their
 * internal thought process. These should be stripped before showing content to users.
 *
 * @param content - The content to filter
 * @returns Filtered content with reasoning tags removed
 *
 * @example
 * const content = "Hello! <think>I should be friendly</think> How can I help?";
 * const filtered = removeReasoningTags(content);
 * // Result: "Hello!  How can I help?"
 */
export function removeReasoningTags(content: string): string {
  // List of reasoning tags to remove (case-insensitive)
  const reasoningTags = [
    'think',
    'thinking',
    'reasoning',
    'internal',
    'scratch',
    'scratchpad',
  ];

  let filtered = content;

  // Remove each type of reasoning tag
  for (const tag of reasoningTags) {
    const regex = new RegExp(`<${tag}>[\\s\\S]*?<\\/${tag}>`, 'gi');
    filtered = filtered.replace(regex, '');
  }

  return filtered.trim();
}

/**
 * Remove system feedback messages from content
 *
 * System feedback messages are internal error messages meant for the agent,
 * not for users. They start with [SYSTEM ERROR: or [SYSTEM WARNING:.
 *
 * @param content - The content to filter
 * @returns Content with system feedback removed
 *
 * @example
 * const content = "[SYSTEM ERROR: No routing decision found] Hello there!";
 * const filtered = removeSystemFeedback(content);
 * // Result: "Hello there!"
 */
export function removeSystemFeedback(content: string): string {
  return content.replace(/\[SYSTEM (ERROR|WARNING):[\s\S]*?\]/gi, '').trim();
}

/**
 * Parse JSON-encoded content arrays and filter out function calls
 *
 * Some LLMs return content as JSON-encoded arrays like:
 * "[{\"type\":\"text\",\"text\":\"Hello\"}]"
 *
 * This function detects and parses such content, extracting only text items
 * and filtering out functionCalls which are internal LLM structures.
 *
 * Handles both single and double-encoded JSON strings.
 *
 * @param content - The content to parse
 * @returns Parsed text content with functionCall items removed, or original content if not JSON
 *
 * @example
 * // Simple text content
 * const content1 = "[{\"type\":\"text\",\"text\":\"Hello\"}]";
 * const parsed1 = parseJsonContent(content1);
 * // Result: "Hello"
 *
 * @example
 * // Mixed content with text and functionCall
 * const content2 = "[{\"type\":\"text\",\"text\":\"I'll update that.\"},
 *                    {\"type\":\"functionCall\",\"functionCall\":{\"name\":\"update_tool\"}}]";
 * const parsed2 = parseJsonContent(content2);
 * // Result: "I'll update that."
 */
export function parseJsonContent(content: string): string {
  // Check if content looks like a JSON array or object
  const trimmed = content.trim();
  if (
    (!trimmed.startsWith('[') || !trimmed.endsWith(']')) &&
    (!trimmed.startsWith('{') || !trimmed.endsWith('}'))
  ) {
    return content;
  }

  try {
    const parsed = JSON.parse(content) as LLMContentItem | LLMContentItem[];

    // Handle array format
    if (Array.isArray(parsed)) {
      // If it's an empty array, return empty string (will be filtered out)
      if (parsed.length === 0) {
        return '';
      }

      // Filter array to extract only text content, excluding functionCall items
      // This handles mixed arrays like:
      // [{"type":"text","text":"Hello"},{"type":"functionCall","functionCall":{...}}]
      const textItems = parsed
        .filter((item) => {
          // Filter out functionCall items
          if (item.type === 'functionCall' || item.functionCall) {
            return false;
          }
          // Keep text items
          return item.type === 'text' && item.text;
        })
        .map((item) => {
          const text = item.text || '';
          // Check if the text itself is double-encoded JSON
          // This happens when content is serialized multiple times
          if (
            (text.trim().startsWith('[') && text.trim().endsWith(']')) ||
            (text.trim().startsWith('{') && text.trim().endsWith('}'))
          ) {
            try {
              // Recursively parse nested JSON content
              return parseJsonContent(text);
            } catch {
              // If parsing fails, return the text as-is
              return text;
            }
          }
          return text;
        });

      // If we found any text items, join and return them
      if (textItems.length > 0) {
        return textItems.join('');
      }

      // If no text items found (all were functionCall), return empty string
      return '';
    }

    // Handle object format (single item)
    if (typeof parsed === 'object' && parsed !== null) {
      // Filter out functionCall objects
      if (parsed.type === 'functionCall' || parsed.functionCall) {
        return '';
      }

      // Extract text from text objects
      if (parsed.type === 'text' && parsed.text) {
        const text = parsed.text;
        // Check if the text itself is double-encoded JSON
        if (
          (text.trim().startsWith('[') && text.trim().endsWith(']')) ||
          (text.trim().startsWith('{') && text.trim().endsWith('}'))
        ) {
          try {
            return parseJsonContent(text);
          } catch {
            return text;
          }
        }
        return text;
      }
    }
  } catch {
    // Not valid JSON or not the expected format
  }

  return content;
}

/**
 * Unescape common escape sequences in content
 *
 * Some LLMs return content with escaped newlines and tabs.
 * This function converts them to actual characters.
 *
 * @param content - The content to unescape
 * @returns Content with escape sequences converted
 *
 * @example
 * const content = "Hello\\nWorld";
 * const unescaped = unescapeContent(content);
 * // Result: "Hello\nWorld" (actual newline)
 */
export function unescapeContent(content: string): string {
  return content
    .replace(/\\n/g, '\n') // Convert \n to actual newlines
    .replace(/\\t/g, '\t') // Convert \t to actual tabs
    .replace(/\\r/g, '\r'); // Convert \r to actual carriage returns
}

/**
 * Clean and filter LLM content
 *
 * Applies all content filtering operations:
 * 1. Parse JSON-encoded content
 * 2. Unescape escape sequences (newlines, tabs)
 * 3. Remove reasoning tags
 * 4. Trim whitespace
 *
 * @param content - The content to clean
 * @returns Cleaned content ready for display
 *
 * @example
 * const content = "[{\"type\":\"text\",\"text\":\"Hello <think>be nice</think> there!\"}]";
 * const cleaned = cleanContent(content);
 * // Result: "Hello  there!"
 */
export function cleanContent(content: string): string {
  // Step 1: Parse JSON if needed
  let cleaned = parseJsonContent(content);

  // Step 2: Unescape escape sequences
  cleaned = unescapeContent(cleaned);

  // Step 3: Remove reasoning tags
  cleaned = removeReasoningTags(cleaned);

  // Step 4: Trim whitespace (only from start/end, preserving internal formatting)
  cleaned = cleaned.trim();

  return cleaned;
}

/**
 * Check if content is empty or whitespace-only after cleaning
 *
 * @param content - The content to check
 * @returns True if content is empty after cleaning
 */
export function isEmptyContent(content: string): boolean {
  const cleaned = cleanContent(content);

  // Check for empty string
  if (cleaned.length === 0) {
    return true;
  }

  // Check for empty JSON array (literal string "[]")
  if (cleaned === '[]') {
    return true;
  }

  // Check for empty JSON object (literal string "{}")
  if (cleaned === '{}') {
    return true;
  }

  return false;
}

/**
 * Check if content contains function calls (tool calls)
 *
 * Detects both:
 * 1. JSON-encoded content with functionCall items
 * 2. Direct tool_calls in message structure
 *
 * @param content - The content to check (string or array)
 * @returns True if content contains function calls
 *
 * @example
 * const content1 = "[{\"type\":\"functionCall\",\"functionCall\":{\"name\":\"tool\"}}]";
 * hasFunctionCalls(content1); // true
 *
 * @example
 * const content2 = "[{\"type\":\"text\",\"text\":\"Hello\"}]";
 * hasFunctionCalls(content2); // false
 */
export function hasFunctionCalls(
  content: string | Array<{ type: string; functionCall?: unknown }>,
): boolean {
  // Handle array format (already parsed)
  if (Array.isArray(content)) {
    return content.some(
      (item) => item.type === 'functionCall' || item.functionCall,
    );
  }

  // Handle string format (needs parsing)
  if (typeof content === 'string') {
    const trimmed = content.trim();

    // Quick check for functionCall keyword
    if (!trimmed.includes('functionCall')) {
      return false;
    }

    // Try to parse as JSON
    if (
      (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
      (trimmed.startsWith('{') && trimmed.endsWith('}'))
    ) {
      try {
        const parsed = JSON.parse(content) as LLMContentItem | LLMContentItem[];

        // Handle array format
        if (Array.isArray(parsed)) {
          return parsed.some(
            (item) => item.type === 'functionCall' || item.functionCall,
          );
        }

        // Handle object format
        if (typeof parsed === 'object' && parsed !== null) {
          return parsed.type === 'functionCall' || !!parsed.functionCall;
        }
      } catch {
        // Not valid JSON, check for literal string match
        return trimmed.includes('"type":"functionCall"');
      }
    }
  }

  return false;
}
