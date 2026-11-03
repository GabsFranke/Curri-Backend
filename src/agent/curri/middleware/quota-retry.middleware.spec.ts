import { AIMessage } from '@langchain/core/messages';
import { quotaEventEmitter } from '../../utils/quota-event-emitter';
import { createQuotaRetryMiddleware } from './quota-retry.middleware';

describe('quota-retry.middleware', () => {
  const request = (signal?: AbortSignal) =>
    ({
      model: { id: 'primary' },
      messages: [],
      tools: [],
      runtime: { context: { sessionId: 's1', taskId: 't1' }, signal },
    }) as never;
  const throttled = () => new Error('ThrottlingException: Too many requests');
  const middleware = createQuotaRetryMiddleware();

  let events: { retryDelay?: number; sessionId?: string }[];
  const onEvent = (event: (typeof events)[number]) => events.push(event);

  beforeEach(() => {
    jest.useFakeTimers();
    events = [];
    quotaEventEmitter.onQuotaEvent(onEvent);
  });
  afterEach(() => {
    quotaEventEmitter.removeQuotaEventHandler(onEvent);
    jest.useRealTimers();
  });

  it('passes a successful call through', async () => {
    const handler = jest.fn().mockResolvedValue(new AIMessage('ok'));

    await middleware.wrapModelCall!(request(), handler);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(0);
  });

  it('waits 15 s, then 30 s, warning the UI with each delay, and returns the first success', async () => {
    const handler = jest
      .fn()
      .mockRejectedValueOnce(throttled())
      .mockRejectedValueOnce(throttled())
      .mockResolvedValueOnce(new AIMessage('recovered'));

    const result = middleware.wrapModelCall!(request(), handler);
    await jest.advanceTimersByTimeAsync(14_999);
    expect(handler).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(handler).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(29_999);
    expect(handler).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);

    expect(await result).toEqual(
      expect.objectContaining({ content: 'recovered' }),
    );
    expect(handler).toHaveBeenCalledTimes(3);
    expect(events).toEqual([
      expect.objectContaining({ retryDelay: 15_000, sessionId: 's1' }),
      expect.objectContaining({ retryDelay: 30_000, sessionId: 's1' }),
    ]);
  });

  it('throws the quota error after 3 retries, 45 s the last wait', async () => {
    const error = throttled();
    const handler = jest.fn().mockRejectedValue(error);

    const result = middleware.wrapModelCall!(request(), handler);
    const outcome = expect(result).rejects.toBe(error);
    await jest.advanceTimersByTimeAsync(90_000);
    await outcome;

    expect(handler).toHaveBeenCalledTimes(4);
    expect(events.map((e) => e.retryDelay)).toEqual([15_000, 30_000, 45_000]);
  });

  it('does not retry an error that is not a quota error', async () => {
    const error = new Error('Bad request');
    const handler = jest.fn().mockRejectedValue(error);

    await expect(middleware.wrapModelCall!(request(), handler)).rejects.toBe(
      error,
    );
    expect(handler).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(0);
  });

  it('stops waiting when the run is aborted', async () => {
    const controller = new AbortController();
    const handler = jest.fn().mockRejectedValue(throttled());

    const result = middleware.wrapModelCall!(
      request(controller.signal),
      handler,
    );
    const outcome = expect(result).rejects.toMatchObject({
      name: 'AbortError',
    });
    await jest.advanceTimersByTimeAsync(5_000);
    controller.abort();
    await outcome;

    expect(handler).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not retry when the run is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = throttled();
    const handler = jest.fn().mockRejectedValue(error);

    await expect(
      middleware.wrapModelCall!(request(controller.signal), handler),
    ).rejects.toBe(error);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
