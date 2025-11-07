import { type BaseMessage } from '@langchain/core/messages';
import { type AgentAction, type AgentFinish } from '@langchain/core/agents';
import { Annotation } from '@langchain/langgraph';
import { type AgentContext } from '../dto/agent-state.dto';
import { type TypedAgentStep } from './agent-stream.types';

/**
 * Represents an entry in the hierarchy execution history
 */
export interface HierarchyHistoryEntry {
  tier: 'supervisor' | 'coordinator' | 'specialist';
  agent: string;
  timestamp: string;
  action: string;
  result?: unknown;
}

/**
 * Represents a step in a multi-step workflow
 */
export interface WorkflowStep {
  stepNumber: number;
  tier: 'supervisor' | 'coordinator' | 'specialist';
  agent: string;
  task: string;
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  result?: unknown;
}

export const AgentStateAnnotation = Annotation.Root({
  // --- Fields from original AgentState ---
  // input: Annotation<string>(),
  messages: Annotation<BaseMessage[]>({
    reducer: (x, y) => x.concat(y),
    default: () => [],
  }),
  context: Annotation<AgentContext | undefined>(),
  agent_outcome: Annotation<AgentAction | AgentFinish | undefined>(),
  intermediate_steps: Annotation<TypedAgentStep[]>({
    reducer: (x, y) => x.concat(y),
    default: () => [],
  }),
  parts: Annotation<TypedAgentStep[]>({
    reducer: (x, y) => x.concat(y),
    default: () => [],
  }),
  steps: Annotation<TypedAgentStep[]>({
    reducer: (x, y) => x.concat(y),
    default: () => [],
  }),

  // --- New conversational fields ---
  current_goal: Annotation<string>(),
  user_feedback: Annotation<string>({
    reducer: (_x, y) => y, // Always take the new value
    default: () => '',
  }),
  is_paused: Annotation<boolean>({
    reducer: (_x, y) => y, // Always take the new value
    default: () => false,
  }),
  agent_reasoning: Annotation<string>({
    reducer: (x, y) => (x ?? '') + y, // Append new reasoning
    default: () => '',
  }),

  // --- Hierarchical agent tracking fields ---
  active_coordinator: Annotation<string | undefined>({
    reducer: (_x, y) => y, // Always take the new value
  }),
  active_specialist: Annotation<string | undefined>({
    reducer: (_x, y) => y, // Always take the new value
  }),
  hierarchy_history: Annotation<HierarchyHistoryEntry[]>({
    reducer: (x, y) => x.concat(y), // Append new history entries
    default: () => [],
  }),

  // --- Shared artifacts for data passing between tiers ---
  shared_artifacts: Annotation<Record<string, unknown>>({
    reducer: (x, y) => ({ ...x, ...y }), // Merge artifacts
    default: () => ({}),
  }),

  // --- Workflow tracking for multi-step workflows ---
  workflow_plan: Annotation<WorkflowStep[] | undefined>(),
  current_step: Annotation<number>({
    reducer: (_x, y) => y, // Always take the new value
    default: () => 0,
  }),
});

export type AgentState = typeof AgentStateAnnotation.State;
