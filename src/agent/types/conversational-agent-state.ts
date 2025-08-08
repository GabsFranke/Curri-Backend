import { type BaseMessage } from '@langchain/core/messages';
import { Annotation } from '@langchain/langgraph';
import { type AgentAction, type AgentFinish } from 'langchain/agents';
import { type AgentContext } from '../dto/agent-state.dto';
import { type TypedAgentStep } from './agent-stream.types';

export const ConversationalAgentStateAnnotation = Annotation.Root({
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
});

export type ConversationalAgentState =
  typeof ConversationalAgentStateAnnotation.State;
