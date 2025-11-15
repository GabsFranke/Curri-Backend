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
    goal?: string;
    context?: string;
    constraints?: string;
  }>;
  subtasks?: Array<{
    agent: string;
    description: string;
    goal?: string;
    context?: string;
    constraints?: string;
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
 *   <task agent="agent_name" description="task description" goal="optional goal" context="optional context" constraints="optional constraints" />
 *   <subtask agent="agent_name" description="subtask description" goal="optional goal" context="optional context" constraints="optional constraints" />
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

    // Extract task elements with optional context fields
    // Build a flexible regex that handles attributes in any order
    const taskRegex = /<task\s+([^>]+?)\/>/g;
    const taskMatches = workflowBlock.matchAll(taskRegex);
    const tasks: Array<{
      agent: string;
      description: string;
      goal?: string;
      context?: string;
      constraints?: string;
    }> = [];

    for (const match of taskMatches) {
      const attributesStr = match[1];

      // Extract required attributes
      const agentMatch = attributesStr.match(/agent="([^"]+)"/);
      const descriptionMatch = attributesStr.match(/description="([^"]+)"/);

      const agent = agentMatch?.[1]?.trim();
      const description = descriptionMatch?.[1]?.trim();

      // Validate required attributes
      if (!agent || !description) {
        continue; // Skip invalid tasks
      }

      // Extract optional attributes
      const goalMatch = attributesStr.match(/goal="([^"]+)"/);
      const contextMatch = attributesStr.match(/context="([^"]+)"/);
      const constraintsMatch = attributesStr.match(/constraints="([^"]+)"/);

      const goal = goalMatch?.[1]?.trim();
      const context = contextMatch?.[1]?.trim();
      const constraints = constraintsMatch?.[1]?.trim();

      // Build task object with optional fields only if they have content
      const task: {
        agent: string;
        description: string;
        goal?: string;
        context?: string;
        constraints?: string;
      } = { agent, description };

      if (goal) task.goal = goal;
      if (context) task.context = context;
      if (constraints) task.constraints = constraints;

      tasks.push(task);
    }

    if (tasks.length > 0) {
      decision.tasks = tasks;
    }

    // Extract subtask elements with optional context fields
    const subtaskRegex = /<subtask\s+([^>]+?)\/>/g;
    const subtaskMatches = workflowBlock.matchAll(subtaskRegex);
    const subtasks: Array<{
      agent: string;
      description: string;
      goal?: string;
      context?: string;
      constraints?: string;
    }> = [];

    for (const match of subtaskMatches) {
      const attributesStr = match[1];

      // Extract required attributes
      const agentMatch = attributesStr.match(/agent="([^"]+)"/);
      const descriptionMatch = attributesStr.match(/description="([^"]+)"/);

      const agent = agentMatch?.[1]?.trim();
      const description = descriptionMatch?.[1]?.trim();

      // Validate required attributes
      if (!agent || !description) {
        continue; // Skip invalid subtasks
      }

      // Extract optional attributes
      const goalMatch = attributesStr.match(/goal="([^"]+)"/);
      const contextMatch = attributesStr.match(/context="([^"]+)"/);
      const constraintsMatch = attributesStr.match(/constraints="([^"]+)"/);

      const goal = goalMatch?.[1]?.trim();
      const context = contextMatch?.[1]?.trim();
      const constraints = constraintsMatch?.[1]?.trim();

      // Build subtask object with optional fields only if they have content
      const subtask: {
        agent: string;
        description: string;
        goal?: string;
        context?: string;
        constraints?: string;
      } = { agent, description };

      if (goal) subtask.goal = goal;
      if (context) subtask.context = context;
      if (constraints) subtask.constraints = constraints;

      subtasks.push(subtask);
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
