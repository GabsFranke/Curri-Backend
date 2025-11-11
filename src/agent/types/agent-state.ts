import { type BaseMessage } from '@langchain/core/messages';
import { type AgentAction, type AgentFinish } from '@langchain/core/agents';
import { Annotation, messagesStateReducer } from '@langchain/langgraph';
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

/**
 * Shared state schema definition factory
 * Creates a new state annotation with the same structure but as a separate object
 * This ensures LangGraph properly invokes reducers when merging subgraph updates
 */
const createAgentStateAnnotation = () =>
  Annotation.Root({
    // --- Fields from original AgentState ---
    // input: Annotation<string>(),
    messages: Annotation<BaseMessage[]>({
      reducer: messagesStateReducer, // Built-in reducer that handles deduplication by message ID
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
    active_agent: Annotation<string | undefined>({
      reducer: (_x, y) => y, // Always take the new value (controls handoff)
      default: () => 'supervisor', // Default to supervisor
    }),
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

    // --- Routing support for subgraph-based architecture ---
    goto: Annotation<string | undefined>({
      reducer: (_x, y) => y, // Always take the new value (replace strategy)
    }),
    next_node: Annotation<string | symbol | undefined>({
      reducer: (_x, y) => y, // Always take the new value (for conditional edge routing)
      default: () => undefined,
    }),
  });

/**
 * Supervisor-level state annotation (top level)
 * Used by the main supervisor agent that coordinates coordinators
 */
export const AgentStateAnnotation = createAgentStateAnnotation();

/**
 * Coordinator-level state annotation (middle level)
 * Used by coordinator agents that manage specialists
 * Separate instance ensures proper reducer invocation when merging with supervisor
 */
export const CoordinatorStateAnnotation = createAgentStateAnnotation();

/**
 * Specialist-level state annotation (bottom level)
 * Used by specialist agents that perform specific tasks
 * Separate instance ensures proper reducer invocation when merging with coordinators
 */
export const SpecialistStateAnnotation = createAgentStateAnnotation();

export type AgentState = typeof AgentStateAnnotation.State;
