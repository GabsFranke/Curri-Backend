/**
 * Utility for parsing XML routing tags from LLM responses
 * Used to extract routing decisions from conversational responses
 */

export interface RoutingDecision {
  next: string;
  reasoning?: string;
}

/**
 * Extracts routing decision from XML tags in LLM response
 * Expected format:
 * <routing>
 *   <next>node_name</next>
 *   <reasoning>explanation</reasoning>
 * </routing>
 */
export function parseRoutingFromResponse(
  response: string,
): RoutingDecision | null {
  try {
    // Match the routing block
    const routingMatch = response.match(/<routing>(.*?)<\/routing>/s);

    if (!routingMatch) {
      return null;
    }

    const routingBlock = routingMatch[1];

    // Extract next node
    const nextMatch = routingBlock.match(/<next>(.*?)<\/next>/s);
    const next = nextMatch ? nextMatch[1].trim() : null;

    if (!next) {
      return null;
    }

    // Extract reasoning (optional)
    const reasoningMatch = routingBlock.match(/<reasoning>(.*?)<\/reasoning>/s);
    const reasoning = reasoningMatch ? reasoningMatch[1].trim() : undefined;

    return {
      next,
      reasoning,
    };
  } catch (error) {
    // If parsing fails, return null
    return null;
  }
}

/**
 * Removes routing XML tags from response to get clean user-facing message
 */
export function stripRoutingTags(response: string): string {
  return response.replace(/<routing>.*?<\/routing>/s, '').trim();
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
