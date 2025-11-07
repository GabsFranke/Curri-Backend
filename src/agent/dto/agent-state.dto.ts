import { type BaseMessage } from '@langchain/core/messages';
import { type AgentAction, type AgentFinish } from '@langchain/core/agents';
import { Annotation } from '@langchain/langgraph';
import { type TypedAgentStep } from '../types/agent-stream.types';

/**
 * Defines the shape of the context object passed to agents.
 * It can contain various pieces of information relevant to the agent's task.
 */
export interface AgentContext {
  cv_id?: string;
  // Allow other dynamic properties to align with DTOs
  [key: string]: unknown;
}

export const AgentStateAnnotation = Annotation.Root({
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
});

export type AgentState = typeof AgentStateAnnotation.State;
