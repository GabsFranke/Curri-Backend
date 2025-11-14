/**
 * Utility functions for filtering and cleaning LLM-generated content
 */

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
 * Parse JSON-encoded content arrays
 *
 * Some LLMs return content as JSON-encoded arrays like:
 * "[{\"type\":\"text\",\"text\":\"Hello\"}]"
 *
 * This function detects and parses such content.
 *
 * @param content - The content to parse
 * @returns Parsed text content, or original content if not JSON
 *
 * @example
 * const content = "[{\"type\":\"text\",\"text\":\"Hello\"}]";
 * const parsed = parseJsonContent(content);
 * // Result: "Hello"
 */
export function parseJsonContent(content: string): string {
  // Check if content looks like a JSON array
  if (!content.trim().startsWith('[') || !content.trim().endsWith(']')) {
    return content;
  }

  try {
    const parsed = JSON.parse(content) as Array<{
      type: string;
      text?: string;
      functionCall?: { name: string; args: unknown };
    }>;

    // If it's an empty array, return empty string (will be filtered out)
    if (Array.isArray(parsed) && parsed.length === 0) {
      return '';
    }

    // Filter out tool call content - these are internal LLM structures
    // that should not be shown to users
    if (
      Array.isArray(parsed) &&
      parsed.length > 0 &&
      parsed[0].type === 'functionCall'
    ) {
      return '';
    }

    // Verify it's an array of content objects
    if (
      Array.isArray(parsed) &&
      parsed.length > 0 &&
      parsed[0].type === 'text'
    ) {
      // Extract and join text from all items
      return parsed.map((item) => item.text || '').join('');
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
