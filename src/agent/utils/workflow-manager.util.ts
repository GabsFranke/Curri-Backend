import { type AgentState, type WorkflowTask } from '../types/agent-state';
import { type LoggerService } from '@nestjs/common';

/**
 * WorkflowManager utility class
 * Provides centralized workflow operations for the agent system
 */
export class WorkflowManager {
  /**
   * Create a workflow plan from task definitions
   * @param tasks Array of task definitions (without status)
   * @returns Array of WorkflowTask with first task marked as in_progress
   */
  static createPlan(tasks: Omit<WorkflowTask, 'status'>[]): WorkflowTask[] {
    return tasks.map((task, idx) => ({
      ...task,
      status: idx === 0 ? 'in_progress' : 'pending',
    }));
  }

  /**
   * Mark the current task as in_progress
   * @param state Current agent state
   * @returns Partial state update
   */
  static startTask(state: AgentState): Partial<AgentState> {
    if (!state.workflow_plan || state.workflow_plan.length === 0) {
      return {};
    }

    const currentTask = state.workflow_plan[state.current_task_index];
    if (!currentTask) {
      return {};
    }

    const updatedPlan = [...state.workflow_plan];
    updatedPlan[state.current_task_index] = {
      ...currentTask,
      status: 'in_progress',
    };

    return {
      workflow_plan: updatedPlan,
    };
  }

  /**
   * Mark the current task as completed and advance to next task
   * @param state Current agent state
   * @param result Optional result data from task execution
   * @returns Partial state update
   */
  static completeTask(
    state: AgentState,
    result?: unknown,
  ): Partial<AgentState> {
    if (!state.workflow_plan || state.workflow_plan.length === 0) {
      return {};
    }

    const currentTask = state.workflow_plan[state.current_task_index];
    if (!currentTask) {
      return {};
    }

    const updatedPlan = [...state.workflow_plan];
    updatedPlan[state.current_task_index] = {
      ...currentTask,
      status: 'completed',
      result,
    };

    const nextIndex = state.current_task_index + 1;

    return {
      workflow_plan: updatedPlan,
      current_task_index: nextIndex,
      completed_task_ids: [currentTask.id],
    };
  }

  /**
   * Mark the current task as failed with an error message
   * @param state Current agent state
   * @param error Error message
   * @returns Partial state update
   */
  static failTask(state: AgentState, error: string): Partial<AgentState> {
    if (!state.workflow_plan || state.workflow_plan.length === 0) {
      return {};
    }

    const currentTask = state.workflow_plan[state.current_task_index];
    if (!currentTask) {
      return {};
    }

    const updatedPlan = [...state.workflow_plan];
    updatedPlan[state.current_task_index] = {
      ...currentTask,
      status: 'failed',
      result: { error },
    };

    return {
      workflow_plan: updatedPlan,
      // Note: current_task_index does NOT advance on failure
    };
  }

  /**
   * Check if the workflow is complete
   * @param state Current agent state
   * @returns True if all tasks are complete or current index >= plan length
   */
  static isWorkflowComplete(state: AgentState): boolean {
    if (!state.workflow_plan || state.workflow_plan.length === 0) {
      return false;
    }

    return state.current_task_index >= state.workflow_plan.length;
  }

  /**
   * Check if the workflow has exceeded the maximum task limit
   * @param state Current agent state
   * @returns True if current index >= max tasks
   */
  static hasExceededMaxTasks(state: AgentState): boolean {
    return state.current_task_index >= state.max_workflow_tasks;
  }

  /**
   * Check if an agent has been called too many times (loop detection)
   * @param state Current agent state
   * @param agentName Name of the agent to check
   * @param maxCalls Maximum allowed calls (default: 2)
   * @returns True if agent has been called more than maxCalls times
   */
  static hasAgentLooped(
    state: AgentState,
    agentName: string,
    maxCalls: number = 2,
  ): boolean {
    if (!state.completed_task_ids || state.completed_task_ids.length === 0) {
      return false;
    }

    // Count how many times this agent appears in completed tasks
    const callCount = state.completed_task_ids.filter((taskId) => {
      // Find the task in the workflow plan
      const task = state.workflow_plan?.find((t) => t.id === taskId);
      return task?.agent === agentName;
    }).length;

    return callCount > maxCalls;
  }

  /**
   * Get the current task or null if no workflow or out of bounds
   * @param state Current agent state
   * @returns Current WorkflowTask or null
   */
  static getCurrentTask(state: AgentState): WorkflowTask | null {
    if (!state.workflow_plan || state.workflow_plan.length === 0) {
      return null;
    }

    const currentTask = state.workflow_plan[state.current_task_index];
    return currentTask || null;
  }

  /**
   * Format workflow state for display in system messages
   * @param state Current agent state
   * @param logger Optional logger for debugging
   * @returns Formatted string for [WORKFLOW STATE] section
   */
  static formatForPrompt(state: AgentState, logger?: LoggerService): string {
    if (!state.workflow_plan || state.workflow_plan.length === 0) {
      return '';
    }

    const lines: string[] = [];

    // Progress header with current task info
    const currentTask = state.workflow_plan[state.current_task_index];
    const totalTasks = state.workflow_plan.length;
    const currentIndex = state.current_task_index;

    let progressLine = `Progress: Task ${currentIndex + 1}/${totalTasks}`;
    if (currentTask && currentTask.depth > 0) {
      progressLine += ` (Subtask ${currentTask.id})`;
    }
    lines.push(progressLine);

    // Task list with status symbols
    for (const task of state.workflow_plan) {
      const indent = '  '.repeat(task.depth);
      let symbol = '○'; // pending

      if (task.status === 'completed') {
        symbol = '✓';
      } else if (task.status === 'in_progress') {
        symbol = '⋯';
      } else if (task.status === 'failed') {
        symbol = '✗';
      }

      // Show arrow for current task
      const arrow = task.index === currentIndex ? '→ ' : '  ';

      const taskType = task.depth === 0 ? 'Task' : 'Subtask';
      const tierAgent = `[${task.tier}/${task.agent}]`;

      lines.push(
        `${arrow}${indent}${symbol} ${taskType} ${task.id}: ${task.description} ${tierAgent}`,
      );
    }

    // Check for repeated agent calls
    const agentCounts = new Map<string, number>();
    for (const taskId of state.completed_task_ids || []) {
      const task = state.workflow_plan.find((t) => t.id === taskId);
      if (task) {
        agentCounts.set(task.agent, (agentCounts.get(task.agent) || 0) + 1);
      }
    }

    const repeatedAgents = Array.from(agentCounts.entries())
      .filter(([_, count]) => count > 1)
      .map(([agent, count]) => `${agent}(${count}x)`)
      .join(', ');

    if (repeatedAgents) {
      lines.push(`⚠ Repeated calls: ${repeatedAgents}`);
      if (logger) {
        logger.warn(`Workflow has repeated agent calls: ${repeatedAgents}`);
      }
    }

    return lines.join('\n');
  }

  /**
   * Reset workflow state (clear all workflow fields)
   * @returns Partial state update to clear workflow
   */
  static reset(): Partial<AgentState> {
    return {
      workflow_plan: undefined,
      current_task_index: 0,
      completed_task_ids: [],
    };
  }
}
