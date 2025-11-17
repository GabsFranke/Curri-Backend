/**
 * Utility for merging workflow updates from agents
 * Handles comparing, updating, adding, and removing workflow tasks
 */

import { type WorkflowTask } from '../types/agent-state';
import { type LoggerService } from '../../logger/logger.service';

/**
 * Parsed task from agent XML output (before conversion to WorkflowTask)
 */
export interface ParsedTask {
  id: string;
  agent: string;
  description: string;
  status?: 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled';
  goal?: string;
  context?: string;
  constraints?: string;
}

/**
 * Merge incoming workflow tasks with existing workflow
 *
 * Rules:
 * - Match tasks by ID
 * - Update existing tasks with new values
 * - Add new tasks that don't exist
 * - Keep tasks that are omitted (agents may not have full context)
 * - Coordinators and supervisors can mark tasks as cancelled by omitting them
 * - Re-sort by hierarchical ID after merge
 *
 * @param existing Current workflow tasks
 * @param incoming Parsed tasks from agent output
 * @param agentTier Tier of the agent making the update
 * @param logger Optional logger for debugging
 * @returns Merged and sorted workflow tasks
 */
export function mergeWorkflows(
  existing: WorkflowTask[],
  incoming: ParsedTask[],
  agentTier: 'supervisor' | 'coordinator' | 'specialist',
  logger?: LoggerService,
): WorkflowTask[] {
  const merged = new Map<string, WorkflowTask>();

  // Start with existing tasks
  for (const task of existing) {
    merged.set(task.id, task);
  }

  // Update or add from incoming
  for (const incomingTask of incoming) {
    const existingTask = merged.get(incomingTask.id);

    if (existingTask) {
      // UPDATE: Merge fields, preserving existing values for optional fields if not provided
      merged.set(incomingTask.id, {
        ...existingTask,
        description: incomingTask.description,
        agent: incomingTask.agent,
        status: incomingTask.status ?? existingTask.status,
        // Merge optional fields - use incoming if provided, otherwise keep existing
        goal: incomingTask.goal ?? existingTask.goal,
        context: incomingTask.context ?? existingTask.context,
        constraints: incomingTask.constraints ?? existingTask.constraints,
      });

      logger?.debug(
        `Merged task ${incomingTask.id}: updated description and status`,
      );
    } else {
      // ADD: New task
      const depth = calculateDepth(incomingTask.id);
      const tier = inferTier(incomingTask.agent);

      merged.set(incomingTask.id, {
        index: 0, // Will be recalculated after sorting
        id: incomingTask.id,
        depth,
        tier,
        agent: incomingTask.agent,
        description: incomingTask.description,
        status: incomingTask.status ?? 'pending',
        goal: incomingTask.goal,
        context: incomingTask.context,
        constraints: incomingTask.constraints,
      });

      logger?.debug(
        `Added new task ${incomingTask.id}: ${incomingTask.description}`,
      );
    }
  }

  // Handle removals (only if agent has authority)
  // For now, we keep omitted tasks but could mark them as cancelled
  // This is safer as agents may not have full context
  if (agentTier === 'supervisor' || agentTier === 'coordinator') {
    for (const [id, task] of merged.entries()) {
      const incomingHasTask = incoming.find((t) => t.id === id);
      if (
        !incomingHasTask &&
        task.status !== 'completed' &&
        task.status !== 'cancelled'
      ) {
        // Task was omitted by coordinator/supervisor - they may want to remove it
        // For safety, we'll keep it but this is where removal logic could go
        logger?.debug(
          `Task ${id} was omitted by ${agentTier} but keeping it (not marking as cancelled)`,
        );
      }
    }
  }

  // Sort by hierarchical ID to maintain proper order
  const sortedTasks = Array.from(merged.values()).sort((a, b) =>
    compareIds(a.id, b.id),
  );

  // Recalculate indices after sorting
  sortedTasks.forEach((task, index) => {
    task.index = index;
  });

  logger?.debug(
    `Workflow merge complete: ${sortedTasks.length} tasks (${incoming.length} incoming, ${existing.length} existing)`,
  );

  return sortedTasks;
}

/**
 * Compare two hierarchical task IDs for sorting
 *
 * Examples:
 * - "1" < "2"
 * - "1.1" < "1.2"
 * - "1.1" < "2"
 * - "1.1.1" < "1.1.2"
 * - "1.9" < "1.10"
 *
 * @param a First task ID
 * @param b Second task ID
 * @returns Negative if a < b, positive if a > b, zero if equal
 */
export function compareIds(a: string, b: string): number {
  const aParts = a.split('.').map(Number);
  const bParts = b.split('.').map(Number);

  // Compare each level of the hierarchy
  for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
    const aVal = aParts[i] || 0;
    const bVal = bParts[i] || 0;

    if (aVal !== bVal) {
      return aVal - bVal;
    }
  }

  return 0;
}

/**
 * Calculate depth from hierarchical task ID
 *
 * Examples:
 * - "1" -> 0 (task)
 * - "1.1" -> 1 (subtask)
 * - "1.1.1" -> 2 (action)
 *
 * @param id Hierarchical task ID
 * @returns Depth level (0 = task, 1 = subtask, 2 = action)
 */
export function calculateDepth(id: string): number {
  return id.split('.').length - 1;
}

/**
 * Infer agent tier from agent name
 *
 * Rules:
 * - "supervisor" -> supervisor
 * - "*_coordinator" -> coordinator
 * - Everything else -> specialist
 *
 * @param agentName Name of the agent
 * @returns Inferred tier
 */
export function inferTier(
  agentName: string,
): 'supervisor' | 'coordinator' | 'specialist' {
  if (agentName === 'supervisor') {
    return 'supervisor';
  }
  if (agentName.endsWith('_coordinator')) {
    return 'coordinator';
  }
  return 'specialist';
}
