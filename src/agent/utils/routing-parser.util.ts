/**
 * Utility for parsing XML routing tags from LLM responses
 * Used to extract routing decisions from conversational responses
 */

export interface RoutingDecision {
  next: string;
  reasoning?: string;
}

export interface WorkflowDecision {
  tasks?: Array<{
    agent: string;
    description: string;
  }>;
  subtasks?: Array<{
    agent: string;
    description: string;
  }>;
}

export interface TaskResultDecision {
  success: boolean;
  message?: string;
  warnings?: string;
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

/**
 * Extracts workflow decision from XML tags in LLM response
 * Expected format:
 * <workflow>
 *   <task agent="agent_name" description="task description" />
 *   <subtask agent="agent_name" description="subtask description" />
 * </workflow>
 */
export function parseWorkflowFromResponse(
  response: string,
): WorkflowDecision | null {
  try {
    // Match the workflow block
    const workflowMatch = response.match(/<workflow>(.*?)<\/workflow>/s);

    if (!workflowMatch) {
      return null;
    }

    const workflowBlock = workflowMatch[1];
    const decision: WorkflowDecision = {};

    // Extract task elements
    const taskMatches = workflowBlock.matchAll(
      /<task\s+agent="([^"]+)"\s+description="([^"]+)"\s*\/>/g,
    );
    const tasks: Array<{ agent: string; description: string }> = [];

    for (const match of taskMatches) {
      const agent = match[1]?.trim();
      const description = match[2]?.trim();

      // Validate required attributes
      if (!agent || !description) {
        continue; // Skip invalid tasks
      }

      tasks.push({ agent, description });
    }

    if (tasks.length > 0) {
      decision.tasks = tasks;
    }

    // Extract subtask elements
    const subtaskMatches = workflowBlock.matchAll(
      /<subtask\s+agent="([^"]+)"\s+description="([^"]+)"\s*\/>/g,
    );
    const subtasks: Array<{ agent: string; description: string }> = [];

    for (const match of subtaskMatches) {
      const agent = match[1]?.trim();
      const description = match[2]?.trim();

      // Validate required attributes
      if (!agent || !description) {
        continue; // Skip invalid subtasks
      }

      subtasks.push({ agent, description });
    }

    if (subtasks.length > 0) {
      decision.subtasks = subtasks;
    }

    // Return null if no valid tasks or subtasks found
    if (!decision.tasks && !decision.subtasks) {
      return null;
    }

    return decision;
  } catch (error) {
    // If parsing fails, return null (graceful handling)
    return null;
  }
}

/**
 * Removes workflow XML tags from response to get clean user-facing message
 */
export function stripWorkflowTags(response: string): string {
  return response.replace(/<workflow>.*?<\/workflow>/s, '').trim();
}

/**
 * Extracts task result decision from XML tags in LLM response
 * Expected format:
 * <task_result>
 *   <success>optional message</success>
 *   <failure>optional error message</failure>
 *   <warnings>optional warnings</warnings>
 * </task_result>
 *
 * Note: <failure> takes precedence over <success> if both are present
 */
export function parseTaskResultFromResponse(
  response: string,
): TaskResultDecision | null {
  try {
    // Match the task_result block
    const taskResultMatch = response.match(
      /<task_result>(.*?)<\/task_result>/s,
    );

    if (!taskResultMatch) {
      return null; // Backward compatible - no XML means assume success
    }

    const taskResultBlock = taskResultMatch[1];

    // Check for failure first (takes precedence)
    const failureMatch = taskResultBlock.match(/<failure>(.*?)<\/failure>/s);
    if (failureMatch) {
      const message = failureMatch[1]?.trim() || undefined;
      return {
        success: false,
        message,
      };
    }

    // Check for success
    const successMatch = taskResultBlock.match(/<success>(.*?)<\/success>/s);
    if (successMatch) {
      const message = successMatch[1]?.trim() || undefined;

      // Check for optional warnings
      const warningsMatch = taskResultBlock.match(
        /<warnings>(.*?)<\/warnings>/s,
      );
      const warnings = warningsMatch ? warningsMatch[1]?.trim() : undefined;

      return {
        success: true,
        message,
        warnings,
      };
    }

    // If neither success nor failure tag found, return null
    return null;
  } catch (error) {
    // If parsing fails, return null (graceful handling)
    return null;
  }
}

/**
 * Removes task_result XML tags and surrounding markdown code fences from response
 * to get clean user-facing message
 */
export function stripTaskResultTags(response: string): string {
  // First strip the markdown code fence with XML tags and content
  let cleaned = response.replace(
    /```xml\s*<task_result>.*?<\/task_result>\s*```/s,
    '',
  );

  // Also handle cases where code fence might be on separate lines or have variations
  cleaned = cleaned.replace(/```xml\s*\n?/g, '');
  cleaned = cleaned.replace(/\n?\s*```\s*$/g, '');

  // Finally, strip any remaining task_result tags (in case they weren't in code fences)
  cleaned = cleaned.replace(/<task_result>.*?<\/task_result>/s, '');

  return cleaned.trim();
}
