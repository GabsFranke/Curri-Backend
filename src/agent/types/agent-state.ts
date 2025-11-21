import { type BaseMessage } from '@langchain/core/messages';
import { Annotation, messagesStateReducer } from '@langchain/langgraph';
import { type AgentContext } from '../dto/agent-state.dto';
import { type TypedAgentStep } from './agent-stream.types';

/**
 * Represents a task in the workflow management system
 */
export interface WorkflowTask {
  index: number; // Array position (0, 1, 2, 3...)
  id: string; // Display ID ("1", "1.1", "1.2", "2")
  depth: number; // 0 = task, 1 = subtask, 2 = sub-subtask
  tier: 'supervisor' | 'coordinator' | 'specialist';
  agent: string; // Agent name (e.g., "profiling_coordinator")
  description: string; // Human-readable task description
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled';
  result?: unknown; // Optional result data from task execution
  goal?: string; // Optional goal/objective for the task
  context?: string; // Optional context information for the task
  constraints?: string; // Optional constraints or requirements for the task
}

/**
 * Records the actions taken by a specialist for coordinator visibility
 */
export interface SpecialistActionRecord {
  specialist: string; // e.g., "profile_metadata_specialist"
  toolsUsed: string[]; // e.g., ["get_profile_section", "add_about_me_metadata_field_tool"]
  timestamp?: number; // Optional for ordering
}

/**
 * Consolidated routing state for agent orchestration
 * Replaces multiple scattered routing fields with a single source of truth
 * All fields are optional to support partial updates via the merge reducer
 */
export interface RoutingState {
  /** Currently active agent (supervisor, coordinator name, or specialist name) */
  active_agent?: string;
  /** Currently active specialist (if a specialist is waiting for user input) */
  active_specialist?: string;
  /** Next node to route to (for conditional edge routing) */
  next_node?: string | symbol;
  /** Reasoning behind the routing decision */
  reasoning?: string;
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

    // --- Conversational fields ---
    is_paused: Annotation<boolean>({
      reducer: (_x, y) => y, // Always take the new value
      default: () => false,
    }),

    // --- Routing state (consolidated) ---
    routing: Annotation<RoutingState>({
      reducer: (x, y) => ({ ...x, ...y }), // Merge routing updates
      default: () => ({
        active_agent: 'supervisor',
        next_node: undefined,
        reasoning: undefined,
      }),
    }),

    // --- Shared artifacts for data passing between tiers ---
    shared_artifacts: Annotation<Record<string, unknown>>({
      reducer: (x, y) => ({ ...x, ...y }), // Merge artifacts
      default: () => ({}),
    }),

    // --- Workflow tracking for multi-step workflows ---
    workflow_plan: Annotation<WorkflowTask[] | undefined>({
      reducer: (_x, y) => y, // Replace entire plan
    }),
    current_task_index: Annotation<number>({
      reducer: (_x, y) => y, // Always take the new value
      default: () => 0,
    }),
    completed_task_ids: Annotation<string[]>({
      reducer: (x, y) => [...x, ...y], // Append
      default: () => [],
    }),
    max_workflow_tasks: Annotation<number>({
      reducer: (_x, y) => y,
      default: () => 50,
    }),

    // --- Routing support for subgraph-based architecture ---
    goto: Annotation<string | undefined>({
      reducer: (_x, y) => y, // Always take the new value (replace strategy)
    }),

    // --- Tool tracking for observability ---
    trackedToolCalls: Annotation<SpecialistActionRecord[] | undefined>({
      reducer: (x, y) => {
        // Append new action records to existing ones
        const existing = x || [];
        const incoming = y || [];
        return existing.length > 0 || incoming.length > 0
          ? [...existing, ...incoming]
          : undefined;
      },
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
