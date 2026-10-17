import { MODEL_CALL_TIMEOUT_MS, modelCallSignal } from './llm-timeout.util';

describe('modelCallSignal', () => {
  /** `AbortSignal.timeout` answering a signal the test aborts. */
  const fakeTimeout = (): AbortController => {
    const timer = new AbortController();
    jest.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal);
    return timer;
  };

  afterEach(() => jest.restoreAllMocks());

  it('times a model call out after 2 minutes', () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');

    modelCallSignal();

    expect(MODEL_CALL_TIMEOUT_MS).toBe(120_000);
    expect(timeout).toHaveBeenCalledWith(120_000);
  });

  it('is the timeout alone for a caller with no signal', () => {
    const timer = fakeTimeout();

    expect(modelCallSignal()).toBe(timer.signal);
  });

  it("aborts once the timeout ends, with its reason, leaving the caller's signal alone", () => {
    const timer = fakeTimeout();
    const caller = new AbortController();
    const signal = modelCallSignal(caller.signal);
    expect(signal.aborted).toBe(false);

    const reason = new DOMException('timed out', 'TimeoutError');
    timer.abort(reason);

    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe(reason);
    expect(caller.signal.aborted).toBe(false);
  });

  it("aborts as soon as the caller's signal is aborted, with its reason", () => {
    fakeTimeout();
    const caller = new AbortController();
    const signal = modelCallSignal(caller.signal);

    const reason = new Error('lease lost');
    caller.abort(reason);

    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe(reason);
  });

  it('is aborted from the start for a caller already cancelled', () => {
    const caller = new AbortController();
    caller.abort(new Error('lease lost'));

    expect(modelCallSignal(caller.signal).aborted).toBe(true);
  });

  it('aborts on a real timer, combined with a caller signal', async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    jest.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(5));
    const signal = modelCallSignal(new AbortController().signal);

    await new Promise((resolve) =>
      signal.addEventListener('abort', resolve, { once: true }),
    );

    expect((signal.reason as DOMException).name).toBe('TimeoutError');
  });
});
