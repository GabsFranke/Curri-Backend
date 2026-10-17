import { isThrottlingError, withThrottleRetry } from './llm-retry.util';

const noSleep = jest.fn(() => Promise.resolve());

/** The Bedrock error seen in a real match run. */
function bedrockThrottle(): Error {
  return Object.assign(
    new Error('Too many requests, please wait before trying again.'),
    {
      name: 'ThrottlingException',
      $metadata: { httpStatusCode: 429 },
    },
  );
}

describe('isThrottlingError', () => {
  it.each<[string, unknown]>([
    ['the Bedrock ThrottlingException', bedrockThrottle()],
    ['a TooManyRequestsException name', { name: 'TooManyRequestsException' }],
    ['an SDK 429 status', { $metadata: { httpStatusCode: 429 } }],
    ['an HTTP 429 status', { status: 429 }],
    ['a statusCode 429', { statusCode: 429 }],
    ['a throttling message', new Error('Rate exceeded')],
    ['a message from a wrapper', new Error('Request was throttled')],
  ])('recognizes %s', (_label, error) => {
    expect(isThrottlingError(error)).toBe(true);
  });

  it.each<[string, unknown]>([
    ['a validation error', new Error('Malformed input request')],
    ['an access error', { name: 'AccessDeniedException', status: 403 }],
    [
      'an end-of-life model',
      new Error('This model version has reached the end of its life.'),
    ],
    ['null', null],
    ['a string', 'Too many requests'],
  ])('does not treat %s as throttling', (_label, error) => {
    expect(isThrottlingError(error)).toBe(false);
  });
});

describe('withThrottleRetry', () => {
  beforeEach(() => noSleep.mockClear());

  it('returns the first successful result without waiting', async () => {
    const call = jest.fn().mockResolvedValue('ok');

    await expect(withThrottleRetry(call, { sleep: noSleep })).resolves.toBe(
      'ok',
    );
    expect(call).toHaveBeenCalledTimes(1);
    expect(noSleep).not.toHaveBeenCalled();
  });

  it('retries throttled calls with doubling waits until one succeeds', async () => {
    const call = jest
      .fn()
      .mockRejectedValueOnce(bedrockThrottle())
      .mockRejectedValueOnce(bedrockThrottle())
      .mockResolvedValue('ok');

    const result = await withThrottleRetry(call, {
      sleep: noSleep,
      baseDelayMs: 1000,
      random: () => 0,
    });

    expect(result).toBe('ok');
    expect(call).toHaveBeenCalledTimes(3);
    expect(noSleep.mock.calls).toEqual([[1000], [2000]]);
  });

  it('caps the backoff at maxDelayMs, then adds at most 25% jitter', async () => {
    const call = jest
      .fn()
      .mockRejectedValueOnce(bedrockThrottle())
      .mockRejectedValueOnce(bedrockThrottle())
      .mockResolvedValue('ok');

    await withThrottleRetry(call, {
      sleep: noSleep,
      baseDelayMs: 1000,
      maxDelayMs: 1500,
      random: () => 0.999,
    });

    expect(noSleep.mock.calls).toEqual([[1250], [1875]]);
  });

  it('gives up after the configured retries and rethrows the throttle', async () => {
    const throttle = bedrockThrottle();
    const call = jest.fn().mockRejectedValue(throttle);
    const onRetry = jest.fn();

    await expect(
      withThrottleRetry(call, { sleep: noSleep, retries: 2, onRetry }),
    ).rejects.toBe(throttle);
    expect(call).toHaveBeenCalledTimes(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('rethrows any other error immediately', async () => {
    const failure = new Error('Malformed input request');
    const call = jest.fn().mockRejectedValue(failure);

    await expect(withThrottleRetry(call, { sleep: noSleep })).rejects.toBe(
      failure,
    );
    expect(call).toHaveBeenCalledTimes(1);
    expect(noSleep).not.toHaveBeenCalled();
  });
});
