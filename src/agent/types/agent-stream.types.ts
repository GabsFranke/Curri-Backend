import { type AgentAction, type AgentStep } from '@langchain/core/agents';

/**
 * Represents the arguments for a single tool call.
 */
export type ToolCallArgs = Record<string, unknown>;

/**
 * Represents a single tool call made by an agent.
 * This is based on the structure observed in the streaming chunks.
 */
export interface ToolCall {
  id: string;
  name: string;
  args: ToolCallArgs;
}

/**
 * Extends the base LangChain AgentAction to include the specific
 * `toolCallId` property observed in streaming chunks.
 */
export interface TypedAgentAction extends AgentAction {
  toolCallId: string;
  tool: string;
  toolInput: ToolCallArgs;
}

/**
 * Represents a step in the agent's reasoning process, including the action taken
 * and the observation that followed. This is a locally defined type to avoid
 * brittle deep imports from langchain.
 */
export interface TypedAgentStep extends AgentStep {
  action: TypedAgentAction;
  observation: string;
}

/**
 * A chunk representing a piece of content streaming from the agent.
 * This is typically a token of text.
 */
export interface ContentStreamChunk {
  content: string;
}

/**
 * A chunk representing the final output from an agent execution.
 */
export interface OutputStreamChunk {
  output: string;
}

/**
 * A chunk representing intermediate steps taken by the agent,
 * such as tool calls and their results.
 */
export interface IntermediateStepsStreamChunk {
  intermediateSteps: TypedAgentStep[];
}

/**
 * A discriminated union representing all possible shapes of a data chunk
 * received from the LangChain agent executor stream.
 */
export type StreamChunk =
  | ContentStreamChunk
  | OutputStreamChunk
  | IntermediateStepsStreamChunk;
