import { type BaseMessage } from '@langchain/core/messages';
import { Annotation, messagesStateReducer } from '@langchain/langgraph';
import { type AgentContext } from '../dto/agent-state.dto';

/**
 * State the tools read at run time: the conversation, the chat context and
 * the ids (cv, template, ...) that tools hand to each other.
 */
export const AgentStateAnnotation = Annotation.Root({
  messages: Annotation<BaseMessage[]>({
    reducer: messagesStateReducer,
    default: () => [],
  }),
  context: Annotation<AgentContext | undefined>(),
  shared_artifacts: Annotation<Record<string, unknown>>({
    reducer: (x, y) => ({ ...x, ...y }),
    default: () => ({}),
  }),
});

export type AgentState = typeof AgentStateAnnotation.State;
