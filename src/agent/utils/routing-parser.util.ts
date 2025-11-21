/**
 * Utility for parsing XML routing tags from LLM responses
 * Used to extract routing decisions from conversational responses
 */

import { XMLParser, XMLValidator } from 'fast-xml-parser';

export interface RoutingDecision {
  next: string;
  reasoning?: string;
}

/**
 * Result type that includes error information
 */
export interface RoutingParseResult {
  decision: RoutingDecision | null;
  error?: {
    type: 'missing' | 'invalid_xml' | 'invalid_structure';
    message: string;
    details?: string;
  };
}

/**
 * Error class for XML parsing failures
 */
export class RoutingParseError extends Error {
  constructor(
    message: string,
    public readonly originalError?: unknown,
  ) {
    super(message);
    this.name = 'RoutingParseError';
  }
}

/**
 * XML parser configuration for routing tags
 */
const xmlParserOptions = {
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseAttributeValue: false,
  parseTagValue: false,
};

/**
 * Extracts routing XML block from response
 */
function extractXmlBlock(response: string, tagName: string): string | null {
  const regex = new RegExp(`<${tagName}>(.*?)</${tagName}>`, 's');
  const match = response.match(regex);
  return match ? `<${tagName}>${match[1]}</${tagName}>` : null;
}

/**
 * Validates routing decision structure
 */
function validateRoutingDecision(parsed: unknown): parsed is {
  routing: { next: string; reasoning?: string };
} {
  if (!parsed || typeof parsed !== 'object') {
    return false;
  }

  const obj = parsed as Record<string, unknown>;

  if (!obj.routing || typeof obj.routing !== 'object') {
    return false;
  }

  const routing = obj.routing as Record<string, unknown>;

  // Validate required 'next' field
  if (!routing.next || typeof routing.next !== 'string') {
    return false;
  }

  // Validate optional 'reasoning' field
  if (
    routing.reasoning !== undefined &&
    typeof routing.reasoning !== 'string'
  ) {
    return false;
  }

  return true;
}

/**
 * Extracts routing decision from XML tags in LLM response
 * Expected format:
 * <routing>
 *   <next>node_name</next>
 *   <reasoning>explanation</reasoning>
 * </routing>
 *
 * Returns result with error details for agent feedback
 */
export function parseRoutingFromResponse(
  response: string,
): RoutingDecision | null {
  const result = parseRoutingFromResponseWithError(response);
  return result.decision;
}

/**
 * Extracts routing decision with detailed error information
 * Use this version when you need to provide specific feedback to the LLM
 */
export function parseRoutingFromResponseWithError(
  response: string,
): RoutingParseResult {
  try {
    // Extract routing block
    const xmlBlock = extractXmlBlock(response, 'routing');

    if (!xmlBlock) {
      return {
        decision: null,
        error: {
          type: 'missing',
          message: 'No routing decision found',
          details:
            'Response must include <routing><next>target</next></routing> tags',
        },
      };
    }

    // Sanitize routing block - remove unknown XML tags
    const sanitizedBlock = sanitizeRoutingBlock(xmlBlock);

    // Validate XML structure
    const validationResult = XMLValidator.validate(sanitizedBlock);
    if (validationResult !== true) {
      const errorMsg = validationResult.err.msg;
      console.warn(`[RoutingParser] Invalid XML structure: ${errorMsg}`);

      return {
        decision: null,
        error: {
          type: 'invalid_xml',
          message: 'Malformed XML in routing block',
          details: `XML validation failed: ${errorMsg}. Ensure all tags are properly closed.`,
        },
      };
    }

    // Parse sanitized XML
    const parser = new XMLParser(xmlParserOptions);
    const parsed = parser.parse(sanitizedBlock);

    // Validate structure
    if (!validateRoutingDecision(parsed)) {
      console.warn(
        '[RoutingParser] Invalid routing structure: missing or invalid "next" field',
      );

      return {
        decision: null,
        error: {
          type: 'invalid_structure',
          message: 'Invalid routing structure',
          details:
            'Routing block must contain a <next> tag with a valid target node name',
        },
      };
    }

    const { next, reasoning } = parsed.routing;

    // Normalize 'END' to '__end__' for internal routing
    const normalizedNext = next.trim() === 'END' ? '__end__' : next.trim();

    return {
      decision: {
        next: normalizedNext,
        reasoning: reasoning?.trim(),
      },
    };
  } catch (error) {
    // Unexpected error - log and return generic error
    console.warn('[RoutingParser] Unexpected error during parsing:', error);

    return {
      decision: null,
      error: {
        type: 'invalid_xml',
        message: 'Failed to parse routing decision',
        details:
          error instanceof Error ? error.message : 'Unknown parsing error',
      },
    };
  }
}

/**
 * Removes routing XML tags from response to get clean user-facing message
 */
export function stripRoutingTags(response: string): string {
  return response.replace(/<routing>.*?<\/routing>/s, '').trim();
}

/**
 * Strips unknown XML tags from inside routing block before parsing
 * Keeps only <next> and <reasoning> tags
 */
function sanitizeRoutingBlock(xmlBlock: string): string {
  try {
    // Extract content between <routing> tags
    const contentMatch = xmlBlock.match(/<routing>(.*?)<\/routing>/s);
    if (!contentMatch) {
      return xmlBlock;
    }

    const content = contentMatch[1];

    // Extract known tags
    const nextMatch = content.match(/<next>(.*?)<\/next>/s);
    const reasoningMatch = content.match(/<reasoning>(.*?)<\/reasoning>/s);

    // Rebuild with only known tags
    let sanitized = '<routing>';
    if (nextMatch) {
      sanitized += `<next>${nextMatch[1]}</next>`;
    }
    if (reasoningMatch) {
      sanitized += `<reasoning>${reasoningMatch[1]}</reasoning>`;
    }
    sanitized += '</routing>';

    return sanitized;
  } catch (error) {
    // If sanitization fails, return original
    console.warn('[RoutingParser] Failed to sanitize routing block:', error);
    return xmlBlock;
  }
}

/**
 * Validates that a routing decision is valid for the given allowed nodes
 */
export function isValidRoutingDecision(
  decision: RoutingDecision | null,
  allowedNodes: string[],
): boolean {
  if (!decision) {
    return false;
  }

  return allowedNodes.includes(decision.next);
}
