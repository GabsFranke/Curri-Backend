/**
 * Unified Tool Call Detection Utility
 *
 * Handles all LLM provider formats for tool calls with optimized priority checking:
 *
 * PRIMARY FORMAT (checked first, skips fallbacks if found):
 * - Standard tool_calls array (normalized by LangChain for OpenAI, Anthropic, Gemini)
 *
 * FALLBACK FORMATS (only checked if standard format is empty):
 * - additional_kwargs.tool_calls (Anthropic edge cases)
 * - functionCall in content array (Gemini mixed content, rare)
 * - XML-style tags: <tool_call>{"name":"tool","args":{}}</tool_call> (legacy)
 * - GLM's own format: <tool_call>tool<arg_key>k</arg_key><arg_value>v</arg_value></tool_call>
 * - Double-encoded JSON (GLM/Qwen edge cases)
 *
 * This utility provides a single source of truth for:
 * 1. Detecting if a message has tool calls (any format)
 * 2. Extracting tool calls for execution (normalized format)
 * 3. Extracting text content while filtering out tool calls (for display)
 * 4. Checking if content has tool calls (for filtering decisions)
 *
 * Performance: Early return on standard format prevents unnecessary fallback checks (~95% of cases)
 */

import { BaseMessage } from '@langchain/core/messages';
import {
  isValidToolName,
  MALFORMED_TOOL_CALL_NAME,
} from './tool-error-handler.util';

export interface ExtractedToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolCallDetectionResult {
  /** Whether the message contains any tool calls in any format */
  hasToolCalls: boolean;
  /** Normalized tool calls extracted from all formats */
  toolCalls: ExtractedToolCall[];
  /** Formats where tool calls were found (for debugging) */
  formats: string[];
  /** Whether the message has text content (separate from tool calls) */
  hasTextContent: boolean;
  /** Clean text content with tool calls filtered out (for display) */
  textContent: string;
}

interface FunctionCallStructure {
  name: string;
  /** As the model wrote them, see toolCallFrom */
  args?: unknown;
  /** Where the Hermes/Qwen text format puts the arguments */
  arguments?: unknown;
}

interface GlmContentItem {
  type?: string;
  text?: string;
  functionCall?: FunctionCallStructure;
}

/**
 * Type guard to check if a value is a valid GLM content object
 */
function isGlmContentItem(value: unknown): value is GlmContentItem {
  return (
    typeof value === 'object' &&
    value !== null &&
    ('type' in value || 'functionCall' in value)
  );
}

/**
 * Type guard to check if a value is a valid function call structure
 */
function isFunctionCallStructure(
  value: unknown,
): value is FunctionCallStructure {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof (value as FunctionCallStructure).name === 'string'
  );
}

/**
 * Safely parses JSON and returns unknown
 */
function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * A tool call found outside `tool_calls`, with its arguments as an object.
 * Models write them under `args` or `arguments`, at times as a JSON string
 * (a blank one for a tool that takes none). Arguments that are still not
 * an object make it a malformed_tool_call holding what was sent, which the
 * tool node answers with an error the model can act on.
 */
function toolCallFrom(
  id: string,
  call: FunctionCallStructure,
): ExtractedToolCall {
  const sent = call.args ?? call.arguments ?? {};
  const args =
    typeof sent !== 'string' ? sent : sent.trim() ? safeJsonParse(sent) : {};
  if (typeof args === 'object' && args !== null && !Array.isArray(args)) {
    return { id, name: call.name, args: args as Record<string, unknown> };
  }
  return {
    id,
    name: MALFORMED_TOOL_CALL_NAME,
    args: { name: call.name, args: sent },
  };
}

/**
 * Parses the body of a GLM tool call: the tool name, then arg_key/arg_value
 * pairs. GLM writes string values as-is and other values as JSON, so the
 * values are kept as written for the caller to type from the tool's schema.
 *
 * The pairs are found with indexOf in one pass: a lazy regex over many
 * unclosed tags backtracks in cubic time and blocks the event loop.
 */
function parseGlmToolCall(body: string): FunctionCallStructure | null {
  const argumentsStart = body.indexOf('<arg_key>');
  const name = (
    argumentsStart === -1 ? body : body.slice(0, argumentsStart)
  ).trim();
  if (!isValidToolName(name)) {
    return null;
  }

  const args: Record<string, unknown> = {};
  let keyTag = argumentsStart;
  while (keyTag !== -1) {
    const keyStart = keyTag + '<arg_key>'.length;
    const keyEnd = body.indexOf('</arg_key>', keyStart);
    if (keyEnd === -1) {
      break;
    }
    let next = keyEnd + '</arg_key>'.length;
    while (/\s/.test(body.charAt(next))) {
      next++;
    }
    // A key not followed by its value is skipped
    if (body.startsWith('<arg_value>', next)) {
      const valueStart = next + '<arg_value>'.length;
      const valueEnd = body.indexOf('</arg_value>', valueStart);
      if (valueEnd === -1) {
        break;
      }
      args[body.slice(keyStart, keyEnd).trim()] = body.slice(
        valueStart,
        valueEnd,
      );
      next = valueEnd + '</arg_value>'.length;
    }
    keyTag = body.indexOf('<arg_key>', next);
  }
  return { name, args };
}

const TOOL_CALL_MARKUP_REGEX =
  /<\/?(tool_call|arg_key|arg_value|function_calls)>|<invoke\s+name=/i;

/**
 * Where tool-call markup starts in text, or -1: a tool call the model wrote
 * into its reply instead of making it through function calling.
 */
export function toolCallMarkupStart(text: string): number {
  return text.search(TOOL_CALL_MARKUP_REGEX);
}

/**
 * Recursively extracts function calls from content array
 * Handles nested and double-encoded JSON formats (e.g., from GLM models)
 *
 * @param content - Array of content items (may contain nested JSON strings)
 * @returns Array of function calls as written
 */
function extractFunctionCallsFromContent(
  content: unknown[],
): FunctionCallStructure[] {
  const calls: FunctionCallStructure[] = [];

  for (const item of content) {
    if (typeof item === 'string') {
      // Handle double-encoded JSON strings (GLM/Qwen models)
      const trimmed = item.trim();
      if (
        (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
        (trimmed.startsWith('{') && trimmed.endsWith('}'))
      ) {
        const parsed = safeJsonParse(item);
        if (Array.isArray(parsed)) {
          // Recursive call for nested arrays
          calls.push(...extractFunctionCallsFromContent(parsed));
        } else if (
          isGlmContentItem(parsed) &&
          parsed.functionCall &&
          parsed.functionCall.name
        ) {
          calls.push(parsed.functionCall);
        }
      }
    } else if (isGlmContentItem(item)) {
      if (item.functionCall && item.functionCall.name) {
        calls.push(item.functionCall);
      }
    }
  }

  return calls;
}

/**
 * Recursively extracts text content from content array, filtering out function calls
 * Handles nested and double-encoded JSON formats
 * Preserves text that appears before, between, and after function calls
 *
 * @param content - Array of content items (may contain nested JSON strings)
 * @returns Array of text strings (to be joined)
 */
function extractTextFromContent(content: unknown[]): string[] {
  const textParts: string[] = [];

  for (const item of content) {
    if (typeof item === 'string') {
      // Handle double-encoded JSON strings
      const trimmed = item.trim();
      if (
        (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
        (trimmed.startsWith('{') && trimmed.endsWith('}'))
      ) {
        const parsed = safeJsonParse(item);
        if (Array.isArray(parsed)) {
          // Recursive call for nested arrays
          textParts.push(...extractTextFromContent(parsed));
        } else if (
          isGlmContentItem(parsed) &&
          parsed.type === 'text' &&
          parsed.text
        ) {
          // Single text object
          textParts.push(parsed.text);
        }
        // Skip functionCall objects
      } else {
        // Plain text string
        textParts.push(item);
      }
    } else if (isGlmContentItem(item)) {
      // Extract text from text items, skip functionCall items
      if (item.type === 'text' && item.text) {
        const text = item.text;
        // Check if the text itself is double-encoded JSON
        if (
          typeof text === 'string' &&
          ((text.trim().startsWith('[') && text.trim().endsWith(']')) ||
            (text.trim().startsWith('{') && text.trim().endsWith('}')))
        ) {
          const parsed = safeJsonParse(text);
          if (Array.isArray(parsed)) {
            // Recursive call for nested JSON in text
            textParts.push(...extractTextFromContent(parsed));
          } else if (
            isGlmContentItem(parsed) &&
            parsed.type === 'text' &&
            parsed.text
          ) {
            textParts.push(parsed.text);
          } else if (parsed === null) {
            // Parse failed, use original text
            textParts.push(text);
          }
        } else {
          textParts.push(text);
        }
      }
      // Skip functionCall items completely
    }
  }

  return textParts;
}

/**
 * Comprehensive tool call detection and extraction
 * Checks formats in priority order, skipping fallbacks if standard format is found
 *
 * Priority order:
 * 1. Standard tool_calls array (normalized by LangChain for most providers)
 * 2. Fallback formats (only checked if standard format is empty)
 *
 * @param message - The message to analyze
 * @returns Complete detection result with tool calls and text content
 */
export function detectToolCalls(message: BaseMessage): ToolCallDetectionResult {
  const toolCalls: ExtractedToolCall[] = [];
  const formats: string[] = [];
  let textContent = '';
  let hasTextContent = false;

  // WATERFALL PATTERN: Try each format in priority order, stop at first match

  // Check 1: Standard tool_calls array (OpenAI, Anthropic, Gemini - normalized by LangChain)
  if (
    'tool_calls' in message &&
    Array.isArray((message as Record<string, unknown>).tool_calls) &&
    ((message as Record<string, unknown>).tool_calls as unknown[]).length > 0
  ) {
    const standardToolCalls = (message as Record<string, unknown>)
      .tool_calls as ExtractedToolCall[];
    toolCalls.push(...standardToolCalls);
    formats.push('tool_calls');

    // Extract text content from message.content (standard format)
    if (typeof message.content === 'string') {
      textContent = message.content;
      hasTextContent = textContent.trim().length > 0;
    } else if (Array.isArray(message.content)) {
      // Handle mixed content (text + tool calls)
      const textParts = extractTextFromContent(message.content);
      if (textParts.length > 0) {
        textContent = textParts.join('');
        hasTextContent = textContent.trim().length > 0;
      }
    }

    // Found tool calls - return immediately
    return {
      hasToolCalls: true,
      toolCalls,
      formats,
      hasTextContent,
      textContent: textContent.trim(),
    };
  }

  // Check 2: additional_kwargs.tool_calls (Anthropic fallback, rare)
  if (
    message.additional_kwargs?.tool_calls &&
    Array.isArray(message.additional_kwargs.tool_calls) &&
    message.additional_kwargs.tool_calls.length > 0
  ) {
    const additionalToolCalls = message.additional_kwargs.tool_calls as Array<{
      id?: string;
      name?: string;
      args?: unknown;
      [key: string]: unknown;
    }>;
    for (const call of additionalToolCalls) {
      if (call.name) {
        toolCalls.push(
          toolCallFrom(call.id || `additional_${Date.now()}`, {
            ...call,
            name: call.name,
          }),
        );
      }
    }
    // Raw OpenAI-format calls have no top-level name; LangChain parses those
    // into tool_calls/invalid_tool_calls, so fall through when none matched
    if (toolCalls.length > 0) {
      formats.push('additional_kwargs.tool_calls');

      // Extract text content
      if (typeof message.content === 'string') {
        textContent = message.content;
        hasTextContent = textContent.trim().length > 0;
      }

      // Found tool calls - return immediately
      return {
        hasToolCalls: true,
        toolCalls,
        formats,
        hasTextContent,
        textContent: textContent.trim(),
      };
    }
  }

  // Check 3: functionCall in content array (Gemini mixed content, rare)
  if (Array.isArray(message.content)) {
    const functionCalls = extractFunctionCallsFromContent(message.content);

    if (functionCalls.length > 0) {
      // Convert to normalized format with generated IDs
      for (let i = 0; i < functionCalls.length; i++) {
        toolCalls.push(
          toolCallFrom(`functionCall_${i}_${Date.now()}`, functionCalls[i]),
        );
      }
      formats.push('content.functionCall');

      // Extract text content (filtering out function calls)
      const textParts = extractTextFromContent(message.content);
      if (textParts.length > 0) {
        textContent = textParts.join('');
        hasTextContent = textContent.trim().length > 0;
      }

      // Found tool calls - return immediately
      return {
        hasToolCalls: true,
        toolCalls,
        formats,
        hasTextContent,
        textContent: textContent.trim(),
      };
    }
  }

  // The reply's text: array content (Anthropic while streaming with tools,
  // Bedrock with reasoning blocks) holds it in its text blocks
  const replyText =
    typeof message.content === 'string'
      ? message.content
      : Array.isArray(message.content)
        ? extractTextFromContent(message.content).join('')
        : '';

  // Check 4: XML-style <tool_call> tags (older models, custom implementations)
  if (replyText) {
    const xmlToolCallRegex = /<tool_call>(.*?)<\/tool_call>/gs;
    const matches = Array.from(replyText.matchAll(xmlToolCallRegex));

    if (matches.length > 0) {
      const unparsedBlocks: number[] = [];
      for (let i = 0; i < matches.length; i++) {
        const jsonContent = matches[i][1].trim();
        const parsed = safeJsonParse(jsonContent);
        if (
          isFunctionCallStructure(parsed) ||
          (isGlmContentItem(parsed) &&
            parsed.functionCall &&
            parsed.functionCall.name)
        ) {
          toolCalls.push(
            toolCallFrom(
              `xml_tool_call_${i}_${Date.now()}`,
              isFunctionCallStructure(parsed) ? parsed : parsed.functionCall!,
            ),
          );
        } else {
          const glmCall =
            parsed === null ? parseGlmToolCall(jsonContent) : null;
          if (glmCall) {
            toolCalls.push(
              toolCallFrom(`xml_tool_call_${i}_${Date.now()}`, glmCall),
            );
          } else {
            unparsedBlocks.push(i);
          }
        }
      }

      if (toolCalls.length > 0) {
        // A block that could not be parsed still gets an answer: the tool
        // node replies to malformed_tool_call with an error the model can act on
        for (const i of unparsedBlocks) {
          toolCalls.push({
            id: `xml_tool_call_${i}_${Date.now()}`,
            name: MALFORMED_TOOL_CALL_NAME,
            args: { text: matches[i][0] },
          });
        }
        formats.push('content.xml.tool_call');

        // Extract text content by removing tool_call tags
        const textWithoutToolCalls = replyText.replace(xmlToolCallRegex, '');
        if (textWithoutToolCalls.trim().length > 0) {
          textContent = textWithoutToolCalls.trim();
          hasTextContent = true;
        }

        // Found tool calls - return immediately
        return {
          hasToolCalls: true,
          toolCalls,
          formats,
          hasTextContent,
          textContent: textContent.trim(),
        };
      }
    }
  }

  // Check 5: Double-encoded JSON string (GLM/Qwen edge case)
  if (typeof message.content === 'string') {
    const trimmed = message.content.trim();
    if (
      (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
      (trimmed.startsWith('{') && trimmed.endsWith('}'))
    ) {
      const parsed = safeJsonParse(message.content);
      // If parse failed (null) and not strict "null", or if not array/object, treat as text
      if (parsed !== null) {
        if (Array.isArray(parsed)) {
          // Check for function calls in parsed array
          const functionCalls = extractFunctionCallsFromContent(parsed);
          if (functionCalls.length > 0) {
            for (let i = 0; i < functionCalls.length; i++) {
              toolCalls.push(
                toolCallFrom(
                  `functionCall_${i}_${Date.now()}`,
                  functionCalls[i],
                ),
              );
            }
            formats.push('content.string.functionCall');

            // Extract text from parsed array
            const textParts = extractTextFromContent(parsed);
            if (textParts.length > 0) {
              textContent = textParts.join('');
              hasTextContent = textContent.trim().length > 0;
            }

            // Found tool calls - return immediately
            return {
              hasToolCalls: true,
              toolCalls,
              formats,
              hasTextContent,
              textContent: textContent.trim(),
            };
          }

          // No tool calls, but extract text from parsed array
          const textParts = extractTextFromContent(parsed);
          if (textParts.length > 0) {
            // Join array parts as text content
            textContent = textParts.join('');
            hasTextContent = textContent.trim().length > 0;
          }
        } else if (isGlmContentItem(parsed)) {
          if (
            parsed.type === 'functionCall' ||
            (parsed.functionCall && parsed.functionCall.name)
          ) {
            const funcName =
              parsed.functionCall?.name ||
              (parsed as unknown as { functionCall: { name: string } })
                .functionCall?.name;

            if (funcName) {
              toolCalls.push(
                toolCallFrom(`functionCall_0_${Date.now()}`, {
                  ...parsed.functionCall,
                  name: funcName,
                }),
              );
              formats.push('content.string.functionCall');

              // Found tool calls - return immediately
              return {
                hasToolCalls: true,
                toolCalls,
                formats,
                hasTextContent: false,
                textContent: '',
              };
            }
          } else if (parsed.type === 'text' && parsed.text) {
            // Single text object
            textContent = parsed.text;
            hasTextContent = textContent.trim().length > 0;
          }
        }
      } else {
        // Parse failed, treat as plain text
        textContent = message.content;
        hasTextContent = textContent.trim().length > 0;
      }
    } else {
      // Plain text string
      textContent = message.content;
      hasTextContent = textContent.trim().length > 0;
    }
  }

  // No tool calls found in any format - extract text content if not already done
  if (!hasTextContent) {
    textContent = replyText;
    hasTextContent = textContent.trim().length > 0;
  }

  return {
    hasToolCalls: toolCalls.length > 0,
    toolCalls,
    formats,
    hasTextContent,
    textContent: textContent.trim(),
  };
}

/**
 * Simple check if a message has any tool calls (any format)
 * Use this for quick boolean checks (e.g., routing decisions, filtering)
 *
 * @param message - The message to check
 * @returns true if message contains tool calls in any format
 */
export function hasAnyToolCalls(message: BaseMessage): boolean {
  return detectToolCalls(message).hasToolCalls;
}

/**
 * Extract all tool calls from a message in normalized format
 * Use this when you need to execute the tool calls
 *
 * @param message - The message to extract from
 * @returns Array of normalized tool calls
 */
export function extractToolCalls(message: BaseMessage): ExtractedToolCall[] {
  return detectToolCalls(message).toolCalls;
}

/**
 * Unescape common escape sequences in content
 * Converts escaped newlines, tabs, and carriage returns to actual characters
 */
function unescapeContent(content: string): string {
  return content
    .replace(/\\n/g, '\n') // Convert \n to actual newlines
    .replace(/\\t/g, '\t') // Convert \t to actual tabs
    .replace(/\\r/g, '\r'); // Convert \r to actual carriage returns
}

/**
 * Remove LLM internal reasoning tags from content
 * Some LLMs use XML-style tags like <think>, <reasoning>, etc. to show their
 * internal thought process. These should be stripped before showing content to users.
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
 * Extract clean text content from a message, filtering out tool calls
 * Use this for displaying content to users or saving to chat history
 * Preserves text that appears before, between, and after tool calls
 *
 * Applies cleaning operations:
 * 1. Filters out tool calls (all formats)
 * 2. Unescapes escape sequences (\n, \t, \r)
 * 3. Removes reasoning tags (<think>, <reasoning>, etc.)
 * 4. Trims whitespace
 *
 * @param message - The message to extract from
 * @returns Clean text content (empty string if no text)
 */
export function extractTextContent(message: BaseMessage): string {
  let text = detectToolCalls(message).textContent;

  // Apply additional cleaning for display
  text = unescapeContent(text);
  text = removeReasoningTags(text);
  text = text.trim();

  return text;
}

/**
 * Check if a message has text content (separate from tool calls)
 * Use this to determine if a message should be displayed to users
 *
 * @param message - The message to check
 * @returns true if message has displayable text content
 */
export function hasTextContent(message: BaseMessage): boolean {
  return detectToolCalls(message).hasTextContent;
}
