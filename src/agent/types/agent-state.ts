import { type BaseMessage } from '@langchain/core/messages';
import { Annotation, messagesStateReducer } from '@langchain/langgraph';
import { type AgentContext } from '../dto/agent-state.dto';
import { type TypedAgentStep } from './agent-stream.types';

/**
 * Records the actions taken by a specialist for coordinator visibility
 */
export interface SpecialistActionRecord {
  specialist: string; // e.g., "profile_metadata_specialist"
  toolsUsed?: string[]; // e.g., ["get_profile_section", "add_about_me_metadata_field_tool"]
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
  next_agent?: string | symbol;
  /** Reasoning behind the routing decision */
  reasoning?: string;
  /** Context for the next agent (instructions from the routing decision) */
  context?: {
    reasoning?: string;
    prompt?: string;
  };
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
        next_agent: undefined,
        reasoning: undefined,
        context: undefined,
      }),
    }),

    // --- Shared artifacts for internal tracking (IDs, references) ---
    // Used by tools/services so agents don't have to remember IDs
    shared_artifacts: Annotation<Record<string, unknown>>({
      reducer: (x, y) => ({ ...x, ...y }), // Merge artifacts
      default: () => ({}),
    }),

    // --- Shared context for agent-to-agent data passing ---
    // Used to pass structured data between agents (e.g., extracted facts from FactExtractor to ProfileCurator)
    // extracted_facts: Map<string, Fact> where key is "section_type:canonical_id"
    shared_context: Annotation<Record<string, unknown>>({
      reducer: (x, y) => {
        // Handle extracted_facts array with deduplication
        if ('extracted_facts' in y && Array.isArray(y.extracted_facts)) {
          const existingFacts = Array.isArray(x?.extracted_facts)
            ? x.extracted_facts
            : [];
          
          // Deduplicate using Map: key is "section_type:canonical_id"
          const factMap = new Map<string, any>();
          
          // Add existing facts
          existingFacts.forEach((fact: any) => {
            const key = `${fact.section_type}:${fact.canonical_id || 'null'}`;
            factMap.set(key, fact);
          });
          
          // Add/replace with new facts
          y.extracted_facts.forEach((fact: any) => {
            const key = `${fact.section_type}:${fact.canonical_id || 'null'}`;
            factMap.set(key, fact);
          });
          
          return {
            ...x,
            ...y,
            extracted_facts: Array.from(factMap.values()),
          };
        }
        
        // Shallow merge for other fields
        return { ...x, ...y };
      },
      default: () => ({}),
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
