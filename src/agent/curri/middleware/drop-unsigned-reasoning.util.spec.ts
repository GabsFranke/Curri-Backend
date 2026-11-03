import { AIMessage, HumanMessage, ToolMessage } from '@langchain/core/messages';
import { dropUnsignedReasoning } from './drop-unsigned-reasoning.util';

describe('dropUnsignedReasoning', () => {
  const toolCall = { id: 'call-1', name: 'ls', args: { path: '/templates/' } };

  it('removes a reasoning block without a signature and keeps the rest of the reply', () => {
    const reply = new AIMessage({
      id: 'reply-1',
      content: [
        { type: 'reasoning', reasoning: 'Look at the files first.' },
        { type: 'text', text: 'Checking the template.' },
      ],
      tool_calls: [toolCall],
      usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
    });

    const [result] = dropUnsignedReasoning([reply]) as AIMessage[];

    expect(result.content).toEqual([
      { type: 'text', text: 'Checking the template.' },
    ]);
    expect(result.id).toBe('reply-1');
    expect(result.tool_calls).toEqual([
      expect.objectContaining({ id: 'call-1', name: 'ls' }),
    ]);
    expect(result.usage_metadata?.output_tokens).toBe(5);
  });

  it('keeps a reasoning block that has its signature', () => {
    const reply = new AIMessage({
      content: [
        { type: 'reasoning', reasoning: 'Signed.', signature: 'sig-abc' },
        { type: 'text', text: 'Done.' },
      ],
    });

    const [result] = dropUnsignedReasoning([reply]);

    expect(result).toBe(reply);
  });

  it('removes unsigned thinking blocks too', () => {
    const reply = new AIMessage({
      content: [
        { type: 'thinking', thinking: 'Unsigned.' },
        { type: 'text', text: 'Answer.' },
      ],
    });

    const [result] = dropUnsignedReasoning([reply]);

    expect(result.content).toEqual([{ type: 'text', text: 'Answer.' }]);
  });

  it('leaves other messages and replies without reasoning unchanged', () => {
    const human = new HumanMessage('Make the headings navy.');
    const plain = new AIMessage('Plain text reply.');
    const tool = new ToolMessage({ content: 'ok', tool_call_id: 'call-1' });

    const result = dropUnsignedReasoning([human, plain, tool]);

    expect(result[0]).toBe(human);
    expect(result[1]).toBe(plain);
    expect(result[2]).toBe(tool);
  });
});
