import {
  AIMessage,
  HumanMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { createProviderCompatMiddleware } from './provider-compat.middleware';

describe('createProviderCompatMiddleware', () => {
  const run = async (
    messages: BaseMessage[],
    response: AIMessage,
    getProviderName: (model: unknown) => string | undefined = () => undefined,
    supportsMedia: (model: unknown) => boolean = () => true,
  ) => {
    const middleware = createProviderCompatMiddleware({
      getProviderName,
      supportsMedia,
    });
    const handler = jest.fn().mockResolvedValue(response);
    const result = await middleware.wrapModelCall!(
      { model: { id: 'm' }, messages, tools: [] } as never,
      handler,
    );
    return {
      result: result as AIMessage,
      sent: (handler.mock.calls[0][0] as { messages: BaseMessage[] }).messages,
    };
  };

  it('answers a tool call with no result in the history it sends', async () => {
    const history = [
      new HumanMessage('hi'),
      new AIMessage({
        content: '',
        tool_calls: [{ id: 'call_1', name: 'get_cv', args: {} }],
      }),
      new HumanMessage('and then?'),
    ];

    const { sent } = await run(history, new AIMessage('ok'));

    expect(sent.map((m) => m.getType())).toEqual([
      'human',
      'ai',
      'tool',
      'human',
    ]);
    expect(history).toHaveLength(3);
  });

  it('strips message names for a Google provider, asking the provider of the request model', async () => {
    const named = new AIMessage({ content: 'hello', name: 'Curri' });
    const seen: unknown[] = [];

    const { sent } = await run([named], new AIMessage('ok'), (model) => {
      seen.push(model);
      return 'google';
    });

    expect(seen).toEqual([{ id: 'm' }]);
    expect(sent[0].name).toBeUndefined();
  });

  it('keeps message names for other providers', async () => {
    const named = new AIMessage({ content: 'hello', name: 'Curri' });

    const { sent } = await run([named], new AIMessage('ok'), () => 'bedrock');

    expect(sent[0].name).toBe('Curri');
  });

  it('turns a tool call with broken arguments into one the tool node answers', async () => {
    const broken = new AIMessage({
      content: '',
      invalid_tool_calls: [
        { id: 'call_1', name: 'get_cv', args: '{oops', error: 'bad json' },
      ],
    });

    const { result } = await run([new HumanMessage('hi')], broken);

    expect(result.tool_calls).toHaveLength(1);
    expect(result.tool_calls![0].name).toBe('malformed_tool_call');
  });

  describe('tool images', () => {
    const history = () => [
      new HumanMessage('look'),
      new AIMessage({
        content: '',
        tool_calls: [{ id: 'c1', name: 'read_file', args: {} }],
      }),
      new ToolMessage({
        content: [
          { type: 'image', mimeType: 'image/png', data: 'QUJD' },
        ] as never,
        tool_call_id: 'c1',
      }),
    ];

    it('sends a tool image as an image in a user message, leaving the history as it was', async () => {
      const messages = history();

      const { sent } = await run(messages, new AIMessage('ok'));

      expect(sent.map((m) => m.getType())).toEqual([
        'human',
        'ai',
        'tool',
        'human',
      ]);
      expect(JSON.stringify(sent[3].content)).toContain(
        'data:image/png;base64,QUJD',
      );
      expect(messages).toHaveLength(3);
      expect(JSON.stringify(messages[2].content)).toContain('"type":"image"');
    });

    it('asks whether the request model supports media', async () => {
      const seen: unknown[] = [];

      const { sent } = await run(
        history(),
        new AIMessage('ok'),
        () => undefined,
        (model) => {
          seen.push(model);
          return false;
        },
      );

      expect(seen).toEqual([{ id: 'm' }]);
      expect(sent).toHaveLength(3);
      expect(JSON.stringify(sent[2].content)).toContain('cannot view images');
    });
  });

  // Bedrock rejects an empty reply in the history, so one left empty once its
  // reasoning is dropped would fail every later message of the chat
  it('sends a stored reply of unsigned reasoning only as a reply with text', async () => {
    const { sent } = await run(
      [
        new HumanMessage('hi'),
        new AIMessage({
          content: [{ type: 'reasoning', reasoning: 'only thinking' }] as never,
        }),
        new HumanMessage('are you there?'),
      ],
      new AIMessage('yes'),
    );

    expect(sent.map((m) => m.getType())).toEqual(['human', 'ai', 'human']);
    expect(sent[1].content).toBe('(no reply)');
  });

  it('returns a normal reply as the same object', async () => {
    const reply = new AIMessage('all fine');

    const { result } = await run([new HumanMessage('hi')], reply);

    expect(result).toBe(reply);
  });

  describe('an empty reply to a tool result', () => {
    const afterTool = () => [
      new HumanMessage('hi'),
      new AIMessage({
        content: '',
        tool_calls: [{ id: 'call_1', name: 'get_cv', args: {} }],
      }),
      new ToolMessage({ content: 'cv', tool_call_id: 'call_1' }),
    ];
    const ask = async (messages: BaseMessage[], replies: AIMessage[]) => {
      const middleware = createProviderCompatMiddleware({
        getProviderName: () => undefined,
        supportsMedia: () => true,
      });
      const handler = jest.fn();
      for (const reply of replies) {
        handler.mockResolvedValueOnce(reply);
      }
      const result = (await middleware.wrapModelCall!(
        { model: { id: 'm' }, messages, tools: [] } as never,
        handler,
      )) as AIMessage;
      const sent = handler.mock.calls.map(
        ([request]) => (request as { messages: BaseMessage[] }).messages,
      );
      return { result, calls: handler.mock.calls.length, sent };
    };

    it('is asked to continue, in that request only', async () => {
      const messages = afterTool();

      const { result, calls, sent } = await ask(messages, [
        new AIMessage(''),
        new AIMessage('Here is your CV'),
      ]);

      expect(calls).toBe(2);
      expect(result.text).toBe('Here is your CV');
      expect(sent[0].map((m) => m.getType())).toEqual(['human', 'ai', 'tool']);
      expect(sent[1].map((m) => m.getType())).toEqual([
        'human',
        'ai',
        'tool',
        'human',
      ]);
      expect(sent[1][3].content).toBe('Please continue');
      expect(messages).toHaveLength(3);
    });

    it('counts a reply of reasoning only as empty', async () => {
      const { calls } = await ask(afterTool(), [
        new AIMessage({
          content: [{ type: 'reasoning', reasoning: 'hmm', signature: 's' }],
        }),
        new AIMessage('done'),
      ]);

      expect(calls).toBe(2);
    });

    it('is asked for once only, and the second reply is returned', async () => {
      const second = new AIMessage('');
      const { result, calls } = await ask(afterTool(), [
        new AIMessage(''),
        second,
        new AIMessage('never asked'),
      ]);

      expect(calls).toBe(2);
      expect(result.text).toBe('');
    });

    it('is not asked again when the reply has a tool call', async () => {
      const { calls } = await ask(afterTool(), [
        new AIMessage({
          content: '',
          tool_calls: [{ id: 'call_2', name: 'get_cv', args: {} }],
        }),
      ]);

      expect(calls).toBe(1);
    });

    it('is left alone when the request does not end with a tool result', async () => {
      const { calls } = await ask(
        [new HumanMessage('hi')],
        [new AIMessage('')],
      );

      expect(calls).toBe(1);
    });
  });
});
