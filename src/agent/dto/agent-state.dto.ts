import { BaseMessage } from '@langchain/core/messages';
import { Annotation } from '@langchain/langgraph';
import { AgentAction, AgentFinish } from 'langchain/agents';
import { ToolsAgentStep } from 'node_modules/langchain/dist/agents/openai_tools';

export const AgentStateAnnotation = Annotation.Root({
  input: Annotation<string>(),
  messages: Annotation<BaseMessage[]>({
    reducer: (x, y) => x.concat(y),
    default: () => [],
  }),
  context: Annotation<Record<string, any> | undefined>(),
  agent_outcome: Annotation<AgentAction | AgentFinish | undefined>(),
  intermediate_steps: Annotation<ToolsAgentStep[]>({
    reducer: (x, y) => x.concat(y),
    default: () => [],
  }),
});

export type AgentState = typeof AgentStateAnnotation.State;
