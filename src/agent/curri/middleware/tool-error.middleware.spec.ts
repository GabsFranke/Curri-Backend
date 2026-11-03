import { ToolMessage } from '@langchain/core/messages';
import { GraphInterrupt } from '@langchain/langgraph';
import { createToolErrorMiddleware } from './tool-error.middleware';

describe('createToolErrorMiddleware', () => {
  const middleware = createToolErrorMiddleware();
  const request = (signal?: AbortSignal) =>
    ({
      toolCall: { id: 'call_1', name: 'write_todo', args: {} },
      tool: { name: 'write_todo' },
      runtime: { signal },
    }) as never;

  it('passes a result through', async () => {
    const result = new ToolMessage({ content: 'ok', tool_call_id: 'call_1' });

    const out = await middleware.wrapToolCall!(
      request(),
      jest.fn().mockResolvedValue(result),
    );

    expect(out).toBe(result);
  });

  it('turns a thrown error into an error tool result the model can read', async () => {
    const out = (await middleware.wrapToolCall!(
      request(),
      jest.fn().mockRejectedValue(new Error('Todo 1 already exists')),
    )) as ToolMessage;

    expect(ToolMessage.isInstance(out)).toBe(true);
    expect(out.content).toBe('Error: Todo 1 already exists');
    expect(out.status).toBe('error');
    expect(out.tool_call_id).toBe('call_1');
    expect(out.name).toBe('write_todo');
  });

  it('handles a thrown value that is not an Error', async () => {
    const out = (await middleware.wrapToolCall!(
      request(),
      jest.fn().mockRejectedValue('plain text'),
    )) as ToolMessage;

    expect(out.content).toBe('Error: plain text');
  });

  it('rethrows when the run was aborted, so Stop still stops it', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = new Error('cancelled');

    await expect(
      middleware.wrapToolCall!(
        request(controller.signal),
        jest.fn().mockRejectedValue(error),
      ),
    ).rejects.toBe(error);
  });

  it('rethrows an AbortError', async () => {
    const error = Object.assign(new Error('aborted'), { name: 'AbortError' });

    await expect(
      middleware.wrapToolCall!(request(), jest.fn().mockRejectedValue(error)),
    ).rejects.toBe(error);
  });

  it('rethrows a LangGraph control signal', async () => {
    const interrupt = new GraphInterrupt();

    await expect(
      middleware.wrapToolCall!(
        request(),
        jest.fn().mockRejectedValue(interrupt),
      ),
    ).rejects.toBe(interrupt);
  });
});
