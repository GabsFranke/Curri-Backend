import { HumanMessage, AIMessage } from '@langchain/core/messages';
import { buildAgentMessages } from './build-agent-messages.util';
import { type AgentState } from '../types/agent-state';

describe('buildAgentMessages', () => {
  const basePrompt = 'You are a helpful assistant.';

  const createMockState = (): AgentState => ({
    messages: [new HumanMessage('Hello'), new AIMessage('Hi there!')],
    context: undefined,
    intermediate_steps: [],
    parts: [],
    steps: [],
    is_paused: false,
    routing: {
      active_agent: 'supervisor',
      next_agent: undefined,
      reasoning: undefined,
      context: {},
    },
    shared_artifacts: {},
    goto: undefined,
    trackedToolCalls: undefined,
    specialist_messages: [],
  });

  describe('basic message building', () => {
    it('should build messages with only base prompt', async () => {
      const state = createMockState();
      const messages = await buildAgentMessages(basePrompt, state);

      expect(messages).toHaveLength(3); // System + 2 conversation messages
      expect(messages[0].content).toBe(basePrompt);
    });

    it('should include agent name and tier when provided', async () => {
      const state = createMockState();
      const messages = await buildAgentMessages(
        basePrompt,
        state,
        'supervisor',
        'supervisor',
      );

      expect(messages).toHaveLength(3);
      expect(messages[0].content).toBe(basePrompt);
    });
  });

  describe('with working context', () => {
    it('should include working context when present', async () => {
      const state = createMockState();
      state.context = {
        cvId: 'cv-123',
        jobDescription: 'Senior Engineer',
      };

      const messages = await buildAgentMessages(basePrompt, state);
      const systemContent = messages[0].content as string;

      expect(systemContent).toContain('[WORKING CONTEXT]');
    });
  });
});
