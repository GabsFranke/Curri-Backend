import {
  BaseChatModel,
  type BaseChatModelParams,
} from '@langchain/core/language_models/chat_models';
import { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import { ChatGenerationChunk, type ChatResult } from '@langchain/core/outputs';
import { quotaEventEmitter } from '../../utils/quota-event-emitter';
import {
  createQuotaFallbackMiddleware,
  isQuotaError,
  stampModelName,
} from './quota-fallback.middleware';

describe('quota-fallback.middleware', () => {
  const primary = { id: 'primary' };
  const fallback = { id: 'fallback' };
  const request = (signal?: AbortSignal) =>
    ({
      model: primary,
      messages: [],
      tools: [],
      runtime: {
        context: { userId: 'u1', sessionId: 's1', taskId: 't1' },
        signal,
      },
    }) as never;
  const throttled = () => new Error('ThrottlingException: Too many requests');

  let events: unknown[];
  const onEvent = (event: unknown) => events.push(event);

  beforeEach(() => {
    events = [];
    quotaEventEmitter.onQuotaEvent(onEvent);
  });
  afterEach(() => quotaEventEmitter.removeQuotaEventHandler(onEvent));

  const build = (
    decision: { shouldFallback: boolean; fallbackProvider: string | null },
    withFallback = true,
  ) => {
    const handleQuotaError = jest.fn().mockReturnValue(decision);
    const middleware = createQuotaFallbackMiddleware({
      llmProxyService: { handleQuotaError },
      providerName: 'bedrock',
      fallbackModel: withFallback ? (fallback as never) : null,
    });
    return { middleware, handleQuotaError };
  };

  it('passes a successful call through', async () => {
    const { middleware, handleQuotaError } = build({
      shouldFallback: true,
      fallbackProvider: 'gemini',
    });
    const handler = jest.fn().mockResolvedValue(new AIMessage('ok'));

    const result = await middleware.wrapModelCall!(request(), handler);

    expect(result).toEqual(expect.objectContaining({ content: 'ok' }));
    expect(handleQuotaError).not.toHaveBeenCalled();
    expect(events).toHaveLength(0);
  });

  it('warns, reports and retries on the fallback model after a quota error', async () => {
    const { middleware, handleQuotaError } = build({
      shouldFallback: true,
      fallbackProvider: 'gemini',
    });
    const error = throttled();
    const handler = jest
      .fn()
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(new AIMessage('from fallback'));

    const result = await middleware.wrapModelCall!(request(), handler);

    expect(result).toEqual(
      expect.objectContaining({ content: 'from fallback' }),
    );
    expect(handler).toHaveBeenCalledTimes(2);
    expect(handler.mock.calls[1][0].model).toBe(fallback);
    expect(handleQuotaError).toHaveBeenCalledWith(error, 'bedrock', {
      userId: 'u1',
      taskId: 't1',
    });
    expect(events).toEqual([
      expect.objectContaining({
        type: 'QUOTA_WARNING',
        sessionId: 's1',
        taskId: 't1',
      }),
    ]);
  });

  it('rethrows when the proxy says not to fall back', async () => {
    const { middleware } = build({
      shouldFallback: false,
      fallbackProvider: null,
    });
    const error = throttled();
    const handler = jest.fn().mockRejectedValue(error);

    await expect(middleware.wrapModelCall!(request(), handler)).rejects.toBe(
      error,
    );
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('rethrows when no fallback model was supplied', async () => {
    const { middleware } = build(
      { shouldFallback: true, fallbackProvider: 'gemini' },
      false,
    );
    const error = throttled();
    const handler = jest.fn().mockRejectedValue(error);

    await expect(middleware.wrapModelCall!(request(), handler)).rejects.toBe(
      error,
    );
  });

  it('rethrows an error that is not a quota error', async () => {
    const { middleware, handleQuotaError } = build({
      shouldFallback: true,
      fallbackProvider: 'gemini',
    });
    const error = new Error('Bad request');
    const handler = jest.fn().mockRejectedValue(error);

    await expect(middleware.wrapModelCall!(request(), handler)).rejects.toBe(
      error,
    );
    expect(handleQuotaError).not.toHaveBeenCalled();
  });

  it('never swallows an AbortError, even one that looks like a quota error', async () => {
    const { middleware, handleQuotaError } = build({
      shouldFallback: true,
      fallbackProvider: 'gemini',
    });
    const error = Object.assign(new Error('Too many requests'), {
      name: 'AbortError',
    });
    const handler = jest.fn().mockRejectedValue(error);

    await expect(middleware.wrapModelCall!(request(), handler)).rejects.toBe(
      error,
    );
    expect(handleQuotaError).not.toHaveBeenCalled();
    expect(events).toHaveLength(0);
  });

  it('rethrows when the run signal is aborted', async () => {
    const { middleware, handleQuotaError } = build({
      shouldFallback: true,
      fallbackProvider: 'gemini',
    });
    const controller = new AbortController();
    controller.abort();
    const error = throttled();
    const handler = jest.fn().mockRejectedValue(error);

    await expect(
      middleware.wrapModelCall!(request(controller.signal), handler),
    ).rejects.toBe(error);
    expect(handleQuotaError).not.toHaveBeenCalled();
  });

  describe('isQuotaError', () => {
    it.each([
      ['ThrottlingException: slow down'],
      ['ServiceQuotaExceededException'],
      ['429 rate_limit_exceeded'],
      ['insufficient_quota'],
      ['Too many requests'],
    ])('detects %s', (message) => {
      expect(isQuotaError(new Error(message))).toBe(true);
    });

    it('detects a quota error by name', () => {
      expect(
        isQuotaError(
          Object.assign(new Error('x'), { name: 'ThrottlingException' }),
        ),
      ).toBe(true);
    });

    it('ignores other errors', () => {
      expect(isQuotaError(new Error('boom'))).toBe(false);
    });
  });
});

describe('stampModelName', () => {
  class WholeModel extends BaseChatModel {
    constructor(params: BaseChatModelParams = {}) {
      super(params);
    }
    _llmType() {
      return 'whole';
    }
    _generate(): Promise<ChatResult> {
      return Promise.resolve({
        generations: [{ text: 'hi', message: new AIMessage('hi') }],
      });
    }
  }
  class StreamingModel extends WholeModel {
    async *_streamResponseChunks() {
      for (const text of ['a', 'b']) {
        yield new ChatGenerationChunk({
          text,
          message: new AIMessageChunk({ content: text }),
        });
      }
      await Promise.resolve();
    }
  }

  it('names the model on a reply read whole', async () => {
    const model = new WholeModel();
    stampModelName(model, 'zai.glm-5');

    const reply = await model.invoke('hi');

    expect(reply.response_metadata.model_name).toBe('zai.glm-5');
  });

  it('names the model once on a reply read in chunks', async () => {
    const model = new StreamingModel();
    stampModelName(model, 'zai.glm-5');

    let merged: AIMessageChunk | undefined;
    for await (const chunk of await model.stream('hi')) {
      merged = merged ? merged.concat(chunk) : chunk;
    }

    expect(merged?.response_metadata.model_name).toBe('zai.glm-5');
  });

  it('names the model on the finish of a reply read as stream events', async () => {
    const model = new StreamingModel();
    stampModelName(model, 'zai.glm-5');

    const reply = await model.streamEvents('hi');

    expect(reply.response_metadata.model_name).toBe('zai.glm-5');
  });

  it('leaves a model that cannot stream without a stream method', () => {
    const model = new WholeModel();
    stampModelName(model, 'zai.glm-5');

    expect(model._streamResponseChunks).toBe(
      BaseChatModel.prototype._streamResponseChunks,
    );
  });

  it('does nothing without a name', async () => {
    const model = new WholeModel();
    stampModelName(model, undefined);

    const reply = await model.invoke('hi');

    expect(reply.response_metadata.model_name).toBeUndefined();
  });
});
