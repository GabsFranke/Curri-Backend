import { type WorkflowTask } from '../types/agent-state';

/**
 * Infers the tier of an agent based on its name
 * @param agentName - The name of the agent (e.g., "supervisor", "profiling_coordinator", "profile_import_specialist")
 * @returns The tier of the agent: 'supervisor', 'coordinator', or 'specialist'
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

/**
 * Inserts subtasks into a workflow plan after the current task
 * @param plan - The current workflow plan
 * @param currentIndex - The index of the current task (parent of subtasks)
 * @param subtasks - The subtasks to insert (should already have correct id, depth, tier, etc.)
 * @returns A new workflow plan with subtasks inserted and all tasks re-indexed
 */
export function insertSubtasks(
  plan: WorkflowTask[],
  currentIndex: number,
  subtasks: WorkflowTask[],
): WorkflowTask[] {
  // Create new plan with subtasks inserted after current task
  const newPlan = [
    ...plan.slice(0, currentIndex + 1),
    ...subtasks,
    ...plan.slice(currentIndex + 1),
  ];

  // Re-index all tasks
  return reindexTasks(newPlan);
}

/**
 * Updates the index field of all tasks in a workflow plan to match their array position
 * @param plan - The workflow plan to re-index
 * @returns A new workflow plan with updated indices
 */
export function reindexTasks(plan: WorkflowTask[]): WorkflowTask[] {
  return plan.map((task, idx) => ({
    ...task,
    index: idx,
  }));
}
