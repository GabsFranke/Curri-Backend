import {
  AIMessage,
  HumanMessage,
  SystemMessage,
} from '@langchain/core/messages';
import { filterMessagesForProvider } from '../filter-messages-for-provider.util';

describe('filterMessagesForProvider', () => {
  describe('Google/Gemini providers', () => {
    it('should remove name property from AIMessage for google provider', () => {
      const message = new AIMessage({
        content: 'Hello',
        name: 'Supervisor',
      });

      const filtered = filterMessagesForProvider([message], 'google');

      expect(filtered).toHaveLength(1);
      expect(filtered[0]).toBeInstanceOf(AIMessage);
      expect((filtered[0] as any).name).toBeUndefined();
      expect(filtered[0].content).toBe('Hello');
    });

    it('should remove name property from AIMessage for gemini provider', () => {
      const message = new AIMessage({
        content: 'Hello',
        name: 'Profiling Coordinator',
      });

      const filtered = filterMessagesForProvider([message], 'gemini');

      expect(filtered).toHaveLength(1);
      expect(filtered[0]).toBeInstanceOf(AIMessage);
      expect((filtered[0] as any).name).toBeUndefined();
      expect(filtered[0].content).toBe('Hello');
    });

    it('should remove name property from HumanMessage for google provider', () => {
      const message = new HumanMessage({
        content: 'Hello',
        name: 'User',
      });

      const filtered = filterMessagesForProvider([message], 'google');

      expect(filtered).toHaveLength(1);
      expect(filtered[0]).toBeInstanceOf(HumanMessage);
      expect((filtered[0] as any).name).toBeUndefined();
      expect(filtered[0].content).toBe('Hello');
    });

    it('should preserve metadata when removing name', () => {
      const message = new AIMessage({
        content: 'Hello',
        name: 'Supervisor',
        additional_kwargs: { test: 'value' },
        response_metadata: { usage: 100 },
        tool_calls: [{ name: 'test_tool', args: {}, id: '123' }],
        usage_metadata: {
          input_tokens: 10,
          output_tokens: 20,
          total_tokens: 30,
        },
        id: 'msg-123',
      });

      const filtered = filterMessagesForProvider([message], 'gemini');

      expect(filtered).toHaveLength(1);
      expect((filtered[0] as any).name).toBeUndefined();
      expect(filtered[0].additional_kwargs).toEqual({ test: 'value' });
      expect((filtered[0] as AIMessage).response_metadata).toEqual({
        usage: 100,
      });
      expect((filtered[0] as AIMessage).tool_calls).toHaveLength(1);
      expect((filtered[0] as AIMessage).usage_metadata).toEqual({
        input_tokens: 10,
        output_tokens: 20,
        total_tokens: 30,
      });
      expect(filtered[0].id).toBe('msg-123');
    });

    it('should handle messages without name property', () => {
      const message = new AIMessage({
        content: 'Hello',
      });

      const filtered = filterMessagesForProvider([message], 'google');

      expect(filtered).toHaveLength(1);
      expect(filtered[0]).toBe(message); // Should return same instance
    });

    it('should handle SystemMessage (not filtered)', () => {
      const message = new SystemMessage({
        content: 'System prompt',
      });

      const filtered = filterMessagesForProvider([message], 'google');

      expect(filtered).toHaveLength(1);
      expect(filtered[0]).toBe(message); // Should return same instance
    });

    it('should handle mixed message types', () => {
      const messages = [
        new SystemMessage({ content: 'System' }),
        new HumanMessage({ content: 'User', name: 'User' }),
        new AIMessage({ content: 'AI', name: 'Supervisor' }),
        new HumanMessage({ content: 'User2' }),
      ];

      const filtered = filterMessagesForProvider(messages, 'gemini');

      expect(filtered).toHaveLength(4);
      expect(filtered[0]).toBe(messages[0]); // SystemMessage unchanged
      expect((filtered[1] as any).name).toBeUndefined(); // HumanMessage name removed
      expect((filtered[2] as any).name).toBeUndefined(); // AIMessage name removed
      expect(filtered[3]).toBe(messages[3]); // HumanMessage without name unchanged
    });
  });

  describe('Other providers', () => {
    it('should not filter messages for openai provider', () => {
      const message = new AIMessage({
        content: 'Hello',
        name: 'Supervisor',
      });

      const filtered = filterMessagesForProvider([message], 'openai');

      expect(filtered).toHaveLength(1);
      expect(filtered[0]).toBe(message); // Should return same instance
      expect((filtered[0] as any).name).toBe('Supervisor');
    });

    it('should not filter messages for anthropic provider', () => {
      const message = new AIMessage({
        content: 'Hello',
        name: 'Supervisor',
      });

      const filtered = filterMessagesForProvider([message], 'anthropic');

      expect(filtered).toHaveLength(1);
      expect(filtered[0]).toBe(message); // Should return same instance
      expect((filtered[0] as any).name).toBe('Supervisor');
    });

    it('should not filter messages when provider is undefined', () => {
      const message = new AIMessage({
        content: 'Hello',
        name: 'Supervisor',
      });

      const filtered = filterMessagesForProvider([message], undefined);

      expect(filtered).toHaveLength(1);
      expect(filtered[0]).toBe(message); // Should return same instance
      expect((filtered[0] as any).name).toBe('Supervisor');
    });
  });

  describe('Edge cases', () => {
    it('should handle empty messages array', () => {
      const filtered = filterMessagesForProvider([], 'google');
      expect(filtered).toEqual([]);
    });

    it('should handle case-insensitive provider names', () => {
      const message = new AIMessage({
        content: 'Hello',
        name: 'Supervisor',
      });

      const filtered1 = filterMessagesForProvider([message], 'GOOGLE');
      const filtered2 = filterMessagesForProvider([message], 'Gemini');
      const filtered3 = filterMessagesForProvider([message], 'GEMINI');

      expect((filtered1[0] as any).name).toBeUndefined();
      expect((filtered2[0] as any).name).toBeUndefined();
      expect((filtered3[0] as any).name).toBeUndefined();
    });

    it('should handle provider names with google/gemini substring', () => {
      const message = new AIMessage({
        content: 'Hello',
        name: 'Supervisor',
      });

      const filtered1 = filterMessagesForProvider([message], 'google-vertex');
      const filtered2 = filterMessagesForProvider([message], 'gemini-pro');

      expect((filtered1[0] as any).name).toBeUndefined();
      expect((filtered2[0] as any).name).toBeUndefined();
    });
  });
});
