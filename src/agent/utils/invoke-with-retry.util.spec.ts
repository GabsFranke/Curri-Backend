import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  ToolMessage,
} from '@langchain/core/messages';
import { LoggerService } from '../../logger/logger.service';
import { invokeWithRetry } from './invoke-with-retry.util';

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
