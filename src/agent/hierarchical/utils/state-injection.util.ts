import { Command } from '@langchain/langgraph';
import { ToolMessage } from '@langchain/core/messages';
import { type AgentState } from '../../types/agent-state';
import {
  type HierarchyHistoryEntry,
  type WorkflowStep,
  type CreateHierarchyEntryParams,
  type CreateWorkflowStepParams,
} from '../types';

/**
 * Creates a hierarchy history entry with timestamp
 */
export function createHierarchyEntry(
  params: CreateHierarchyEntryParams,
): HierarchyHistoryEntry {
  return {
    tier: params.tier,
    agent: params.agent,
    timestamp: new Date().toISOString(),
    action: params.action,
    result: params.result,
  };
}

/**
 * Creates a workflow step
 */
export function createWorkflowStep(
  params: CreateWorkflowStepParams,
): WorkflowStep {
  return {
    stepNumber: params.stepNumber,
    tier: params.tier,
    agent: params.agent,
    task: params.task,
    status: params.status ?? 'pending',
    result: params.result,
  };
}

/**
 * Helper to create a Command object with state updates
 * Used by agents to return multiple state updates
 */
export function createCommandUpdate(updates: Partial<AgentState>): Command {
  return new Command({
    update: updates,
  });
}

/**
 * Helper to create a ToolMessage for returning results to parent agent
 */
export function createToolMessage(
  content: string,
  toolCallId: string,
): ToolMessage {
  return new ToolMessage({
    content,
    tool_call_id: toolCallId,
  });
}

/**
 * Helper to create a Command with both artifacts and messages
 * Common pattern for subagent tools
 */
export function createSubagentResponse(
  output: string,
  toolCallId: string,
  artifacts?: Record<string, unknown>,
  additionalUpdates?: Partial<AgentState>,
): Command {
  return new Command({
    update: {
      messages: [createToolMessage(output, toolCallId)],
      ...(artifacts && { shared_artifacts: artifacts }),
      ...additionalUpdates,
    },
  });
}

/**
 * Extracts parent state context for passing to subagents
 * Useful for filtering what context to pass down
 */
export function extractParentContext(
  state: AgentState,
): Pick<AgentState, 'messages' | 'shared_artifacts' | 'context'> {
  return {
    messages: state.messages,
    shared_artifacts: state.shared_artifacts,
    context: state.context,
  };
}

/**
 * Updates workflow step status
 */
export function updateWorkflowStepStatus(
  workflowPlan: WorkflowStep[] | undefined,
  stepNumber: number,
  status: WorkflowStep['status'],
  result?: unknown,
): WorkflowStep[] | undefined {
  if (!workflowPlan) return undefined;

  return workflowPlan.map((step) =>
    step.stepNumber === stepNumber ? { ...step, status, result } : step,
  );
}

/**
 * Adds a hierarchy entry to the state
 */
export function addHierarchyEntry(
  currentHistory: HierarchyHistoryEntry[],
  entry: CreateHierarchyEntryParams,
): HierarchyHistoryEntry[] {
  return [...currentHistory, createHierarchyEntry(entry)];
}
