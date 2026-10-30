import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  ToolMessage,
} from '@langchain/core/messages';
import { LoggerService } from '../../logger/logger.service';
import { endWithUserTurn, invokeWithRetry } from './invoke-with-retry.util';

describe('invokeWithRetry empty replies', () => {
  const logger = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as LoggerService;

  /** A model that answers with each reply in turn. */
  const scriptedModel = (...replies: AIMessage[]) => {
    const invoke = jest.fn();
    replies.forEach((reply) => invoke.mockResolvedValueOnce(reply));
    const runnable = { invoke, withListeners: () => runnable };
    return {
      runnable: runnable as unknown as Parameters<typeof invokeWithRetry>[0],
      invoke,
    };
  };

  const afterToolResult: BaseMessage[] = [
    new HumanMessage('Update my CV'),
    new AIMessage({
      content: '',
      tool_calls: [{ id: 't1', name: 'update_about_me', args: {} }],
    }),
    new ToolMessage({
      content: 'Error: Could not update',
      name: 'update_about_me',
      tool_call_id: 't1',
    }),
  ];

  it('asks again when the reply to a tool result is empty', async () => {
    const model = scriptedModel(new AIMessage(''), new AIMessage('Fixed it.'));

    const reply = await invokeWithRetry(
      model.runnable,
      afterToolResult,
      logger,
    );

    expect(reply?.content).toBe('Fixed it.');
    expect(model.invoke).toHaveBeenCalledTimes(2);
  });

  it('returns an answer to a tool result written in content blocks without asking again', async () => {
    const answer = new AIMessage({
      content: [
        { type: 'reasoning_content', reasoningText: { text: 'It failed.' } },
        { type: 'text', text: 'I could not update your CV.' },
      ],
    });
    const model = scriptedModel(answer, new AIMessage('Unused.'));

    const reply = await invokeWithRetry(
      model.runnable,
      afterToolResult,
      logger,
    );

    expect(reply).toBe(answer);
    expect(model.invoke).toHaveBeenCalledTimes(1);
  });

  it('asks again when the reply to a tool result has only empty content blocks', async () => {
    const model = scriptedModel(
      new AIMessage({ content: [{ type: 'text', text: '' }] }),
      new AIMessage('Fixed it.'),
    );

    const reply = await invokeWithRetry(
      model.runnable,
      afterToolResult,
      logger,
    );

    expect(reply?.content).toBe('Fixed it.');
    expect(model.invoke).toHaveBeenCalledTimes(2);
  });

  it('asks again only once', async () => {
    const model = scriptedModel(
      new AIMessage(''),
      new AIMessage(''),
      new AIMessage('Too late.'),
    );

    const reply = await invokeWithRetry(
      model.runnable,
      afterToolResult,
      logger,
    );

    expect(reply).toBeNull();
    expect(model.invoke).toHaveBeenCalledTimes(2);
  });

  it('does not ask again when no attempts are left', async () => {
    const model = scriptedModel(new AIMessage(''), new AIMessage('Unused.'));

    const reply = await invokeWithRetry(
      model.runnable,
      afterToolResult,
      logger,
      1,
    );

    expect(reply).toBeNull();
    expect(model.invoke).toHaveBeenCalledTimes(1);
  });

  it('returns a reply whose only tool call has broken arguments', async () => {
    const broken = new AIMessage({
      content: '',
      invalid_tool_calls: [
        { id: 't2', name: 'save_cv', args: '{bad', type: 'invalid_tool_call' },
      ],
    });
    const model = scriptedModel(broken);

    const reply = await invokeWithRetry(
      model.runnable,
      [new HumanMessage('Save it')],
      logger,
    );

    expect(reply).toBe(broken);
  });

  it('ends on an empty reply to a user message', async () => {
    const model = scriptedModel(new AIMessage(''), new AIMessage('Unused.'));

    const reply = await invokeWithRetry(
      model.runnable,
      [new HumanMessage('Hi')],
      logger,
    );

    expect(reply).toBeNull();
    expect(model.invoke).toHaveBeenCalledTimes(1);
  });
});

describe('endWithUserTurn', () => {
  it('adds a user turn when the conversation ends with an assistant message', () => {
    const messages = [new HumanMessage('Tailor my CV'), new AIMessage('Sure')];
    const result = endWithUserTurn(messages);
    expect(result).toHaveLength(3);
    expect(result[2].getType()).toBe('human');
    expect(messages).toHaveLength(2);
  });

  it('leaves a conversation ending with a user message or tool result unchanged', () => {
    const user = [new HumanMessage('Hi')];
    const tool = [
      new HumanMessage('Hi'),
      new ToolMessage({ content: 'done', tool_call_id: 'call-1' }),
    ];
    expect(endWithUserTurn(user)).toBe(user);
    expect(endWithUserTurn(tool)).toBe(tool);
  });

  it('adds the turn to a state object without changing the state itself', () => {
    const state = {
      messages: [new HumanMessage('Hi'), new AIMessage('Hello')],
    } as unknown as Parameters<typeof endWithUserTurn>[0];
    const result = endWithUserTurn(state) as { messages: BaseMessage[] };
    expect(result.messages).toHaveLength(3);
    expect((state as { messages: BaseMessage[] }).messages).toHaveLength(2);
  });
});
