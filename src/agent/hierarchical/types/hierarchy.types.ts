/**
 * Shared types for hierarchical agent architecture
 * Re-exports types from agent-state.ts for convenience
 */

export type {
  HierarchyHistoryEntry,
  WorkflowStep,
} from '../../types/agent-state';

/**
 * Tier levels in the hierarchical architecture
 */
export type AgentTier = 'supervisor' | 'coordinator' | 'specialist';

/**
 * Status of a workflow step
 */
export type WorkflowStepStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'failed';

/**
 * Helper type for creating hierarchy history entries
 */
export interface CreateHierarchyEntryParams {
  tier: AgentTier;
  agent: string;
  action: string;
  result?: unknown;
}

/**
 * Helper type for creating workflow steps
 */
export interface CreateWorkflowStepParams {
  stepNumber: number;
  tier: AgentTier;
  agent: string;
  task: string;
  status?: WorkflowStepStatus;
  result?: unknown;
}
