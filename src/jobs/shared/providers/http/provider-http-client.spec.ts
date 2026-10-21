import axios from 'axios';
import { inspect } from 'util';
import { LoggerService } from '../../../../logger/logger.service';
import { JobProviderError } from '../../errors/job-errors';
import { ProviderAllowance } from '../provider-allowance';
import {
  FailedResponse,
  FailureVerdict,
  PROVIDER_USER_AGENT,
  ProviderHttpClient,
  ProviderHttpClientConfig,
  THROTTLE_RETRY_MARGIN_MS,
  hostOf,
  readNonNegativeInt,
  refusalReason,
} from './provider-http-client';

// Mock axios: no request leaves the test.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn(), post: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const HOUR = 60 * 60 * 1000;

const logger = {
  warn: jest.fn(),
  log: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(
  message: string,
  options: {
    status?: number;
    code?: string;
    data?: unknown;
    headers?: Record<string, string>;
    params?: Record<string, string>;
  } = {},
): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    code: options.code,
    config: { params: options.params },
    response:
      options.status === undefined
        ? undefined
        : {
            status: options.status,
            data: options.data,
            headers: options.headers ?? {},
          },
  });
}

/** Every 8-character run of `secret`: none may be left where it was blanked out. */
function runsOf(secret: string): string[] {
  return Array.from({ length: secret.length - 7 }, (_, index) =>
    secret.slice(index, index + 8),
  );
}

/** Settles a promise while fake timers drive retries and pauses. */
async function settle(promise: Promise<unknown>): Promise<unknown> {
  const settled = promise.catch((error: unknown) => error);
  await jest.runAllTimersAsync();
  return settled;
}

describe('ProviderHttpClient', () => {
  let mockGet: jest.Mock;
  let mockPost: jest.Mock;

  function client(
    overrides: Partial<ProviderHttpClientConfig> = {},
  ): ProviderHttpClient {
    return new ProviderHttpClient({
      source: 'board',
      label: 'Board API',
      baseURL: 'https://board.example',
      logger: logger as unknown as LoggerService,
      minIntervalMs: 0,
      ...overrides,
    });
  }

  /** An allowance gate of `board` that logs to the test logger. */
  function allowanceGate(): ProviderAllowance {
    return new ProviderAllowance(
      'board',
      'Board API',
      logger as unknown as LoggerService,
      HOUR,
    );
  }

  beforeEach(() => {
    mockGet = jest.fn();
    mockPost = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({
      get: mockGet,
      post: mockPost,
    });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );
    logger.warn.mockClear();
    logger.log.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('creates one axios client with the base URL, the timeout and the default headers', () => {
    client({ timeoutMs: 5000 });

    expect(axios.create).toHaveBeenCalledWith({
      baseURL: 'https://board.example',
      timeout: 5000,
      headers: {
        'User-Agent': PROVIDER_USER_AGENT,
        Accept: 'application/json',
      },
    });
  });

  it('sends its own User-Agent when one is configured', () => {
    client({ userAgent: 'Curri-BoardIndex/1.0 (+https://curri-ai.com)' });

    expect(axios.create).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: {
          'User-Agent': 'Curri-BoardIndex/1.0 (+https://curri-ai.com)',
          Accept: 'application/json',
        },
      }),
    );
  });

  it('reports the decoded size of every body received before the default parsing', () => {
    const onResponse = jest.fn();
    client({ onResponse });

    const { transformResponse } = (axios.create as jest.Mock).mock
      .calls[0][0] as { transformResponse: Array<(data: unknown) => unknown> };
    expect(transformResponse.slice(1)).toEqual(
      [axios.defaults.transformResponse].flat(),
    );
    expect(transformResponse[0]('{"name":"Zoë"}')).toBe('{"name":"Zoë"}');
    expect(transformResponse[0](Buffer.from('abcd'))).toEqual(
      Buffer.from('abcd'),
    );
    expect(onResponse.mock.calls).toEqual([[15], [4]]);
  });

  it('GETs with the params and signal, adding the request headers when configured', async () => {
    mockGet.mockResolvedValue({ data: { ok: true } });
    const signal = new AbortController().signal;

    await expect(
      client().get('/search', { q: 'react' }, { signal }),
    ).resolves.toEqual({ ok: true });
    await client({ requestHeaders: () => ({ Authorization: 'Bearer k' }) }).get(
      '/search',
      { q: 'react' },
    );

    expect(mockGet.mock.calls).toEqual([
      ['/search', { params: { q: 'react' }, signal }],
      [
        '/search',
        {
          params: { q: 'react' },
          signal: undefined,
          headers: { Authorization: 'Bearer k' },
        },
      ],
    ]);
  });

  it('POSTs the body with the signal, adding the request headers when configured', async () => {
    mockPost.mockResolvedValue({ data: { data: [] } });
    const signal = new AbortController().signal;
    const body = { job_title_or: ['react'], limit: 10 };

    await expect(
      client().post('/v1/jobs/search', body, { signal }),
    ).resolves.toEqual({ data: [] });
    await client({
      requestHeaders: () => ({ Authorization: 'Bearer k' }),
    }).post('/v1/jobs/search', body);

    expect(mockPost.mock.calls).toEqual([
      ['/v1/jobs/search', body, { signal }],
      [
        '/v1/jobs/search',
        body,
        { signal: undefined, headers: { Authorization: 'Bearer k' } },
      ],
    ]);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('retries a POST like a GET and never logs its body', async () => {
    jest.useFakeTimers();
    mockPost
      .mockRejectedValueOnce(axiosError('Bad Gateway', { status: 502 }))
      .mockRejectedValueOnce(axiosError('Unprocessable', { status: 422 }));

    const error = await settle(
      client().post('/v1/jobs/search', { job_title_or: ['secret title'] }),
    );

    expect(error).toMatchObject({ kind: 'http', status: 422 });
    expect(mockPost).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(
      'secret title',
    );
  });

  describe('retries', () => {
    it('retries a 5xx once by default, one second later', async () => {
      jest.useFakeTimers();
      mockGet
        .mockRejectedValueOnce(axiosError('Bad Gateway', { status: 502 }))
        .mockResolvedValueOnce({ data: 'ok' });

      const pending = client().get('/search', {});
      await jest.advanceTimersByTimeAsync(999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);

      await expect(pending).resolves.toBe('ok');
      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /search request failed (attempt 1/2: HTTP 502), retrying in 1000ms...',
      );
    });

    it('honours the retry count and delay', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValue(axiosError('reset', { code: 'ECONNRESET' }));

      const error = await settle(
        client({ maxRetries: 2, retryDelayMs: 10 }).get('/search', {}),
      );

      expect((error as JobProviderError).kind).toBe('http');
      expect(mockGet).toHaveBeenCalledTimes(3);
    });

    it('reports a timeout after its retry', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValue(
        axiosError('timeout', { code: 'ECONNABORTED' }),
      );

      const error = await settle(client().get('/search', {}));

      expect(error).toMatchObject({
        kind: 'timeout',
        provider: 'board',
        message: 'Board API request timed out',
      });
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it.each(['ECONNABORTED', 'ETIMEDOUT'])(
      'does not retry a timeout (%s) with retryTimeouts false',
      async (code) => {
        jest.useFakeTimers();
        mockGet.mockRejectedValue(axiosError('timeout', { code }));

        const error = await settle(
          client({ retryTimeouts: false }).get('/search', {}),
        );

        expect(error).toMatchObject({ kind: 'timeout' });
        expect(mockGet).toHaveBeenCalledTimes(1);
      },
    );

    it('still retries a 5xx and a network error with retryTimeouts false', async () => {
      jest.useFakeTimers();
      mockGet
        .mockRejectedValueOnce(axiosError('Unavailable', { status: 503 }))
        .mockRejectedValueOnce(axiosError('reset', { code: 'ECONNRESET' }))
        .mockResolvedValueOnce({ data: 'ok' });

      await expect(
        settle(
          client({ retryTimeouts: false, maxRetries: 2 }).get('/search', {}),
        ),
      ).resolves.toBe('ok');
      expect(mockGet).toHaveBeenCalledTimes(3);
    });

    it.each([400, 404, 408])(
      'fails fast on HTTP %s as http',
      async (status) => {
        mockGet.mockRejectedValue(axiosError('Client error', { status }));

        const error = await client()
          .get('/search', {})
          .catch((e) => e);

        expect(error).toMatchObject({ kind: 'http', status });
        expect((error as Error).message).toBe(
          `Board API error: HTTP ${status}: Client error`,
        );
        expect(mockGet).toHaveBeenCalledTimes(1);
      },
    );

    it('does not retry an error that is not from the HTTP client', async () => {
      mockGet.mockRejectedValue(new Error('boom'));

      const error = await client()
        .get('/search', {})
        .catch((e) => e);

      expect(error).toMatchObject({
        kind: 'http',
        message: 'Board API error: boom',
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });
  });

  describe('429', () => {
    it('pauses every request for a long Retry-After, failing fast only the callers that cannot wait', async () => {
      jest.useFakeTimers();
      const spaced = client({ minIntervalMs: 1000 });
      mockGet
        .mockRejectedValueOnce(
          axiosError('Too Many', {
            status: 429,
            headers: { 'retry-after': '120' },
          }),
        )
        .mockResolvedValue({ data: 'ok' });

      const first = spaced.get('/search', { q: 'one' }).catch((e) => e);
      const hurried = spaced
        .get('/search', { q: 'two' }, { deadline: Date.now() + 10_000 })
        .catch((e) => e);
      const patient = spaced.get('/search', { q: 'three' });
      await jest.advanceTimersByTimeAsync(0);

      expect((await first) as JobProviderError).toMatchObject({
        kind: 'rate_limited',
        notSent: false,
        status: 429,
      });
      expect((await hurried) as JobProviderError).toMatchObject({
        kind: 'rate_limited',
        notSent: true,
      });
      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /search rate limit exceeded (HTTP 429); requests paused for 120000ms',
      );

      const impatient = await spaced
        .get('/search', {}, { deadline: Date.now() + 10_000 })
        .catch((e) => e);
      expect((impatient as JobProviderError).kind).toBe('rate_limited');
      expect((impatient as JobProviderError).notSent).toBe(true);

      await jest.advanceTimersByTimeAsync(119_999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await expect(patient).resolves.toBe('ok');
    });
  });

  describe('per-client rate-limit pause', () => {
    it('uses its own default and cap for Retry-After when it does not wait', async () => {
      jest.useFakeTimers();
      const paced = client({
        rateLimitPauseMs: 5_000,
        maxRateLimitPauseMs: 20_000,
        maxThrottleWaitMs: 0,
      });
      mockGet
        .mockRejectedValueOnce(axiosError('Too Many', { status: 429 }))
        .mockRejectedValueOnce(
          axiosError('Too Many', {
            status: 429,
            headers: { 'retry-after': '3600' },
          }),
        )
        .mockResolvedValue({ data: 'ok' });

      await paced.get('/search', {}).catch(() => undefined);
      expect(logger.warn).toHaveBeenLastCalledWith(
        'Board API /search rate limit exceeded (HTTP 429); requests paused for 5000ms',
      );
      await jest.advanceTimersByTimeAsync(5_000);
      await paced.get('/search', {}).catch(() => undefined);
      expect(logger.warn).toHaveBeenLastCalledWith(
        'Board API /search rate limit exceeded (HTTP 429); requests paused for 20000ms',
      );
    });
  });

  describe('throttles', () => {
    it('waits out a short Retry-After and retries, pausing every request meanwhile', async () => {
      jest.useFakeTimers();
      const throttling = client();
      mockGet
        .mockRejectedValueOnce(
          axiosError('Too Many', {
            status: 429,
            headers: { 'retry-after': '2' },
          }),
        )
        .mockResolvedValue({ data: 'ok' });

      const first = throttling.get('/search', { q: 'one' });
      await jest.advanceTimersByTimeAsync(0);
      const second = throttling.get('/search', { q: 'two' });
      await jest.advanceTimersByTimeAsync(1_999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      // Both start once the pause ends (the spacer's next turn is one
      // fake-timer tick later).
      await jest.advanceTimersByTimeAsync(2);

      await expect(first).resolves.toBe('ok');
      await expect(second).resolves.toBe('ok');
      expect(mockGet).toHaveBeenCalledTimes(3);
      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /search throttled (HTTP 429); waiting 2000ms and retrying',
      );
    });

    it('retries in the first slot after the pause, ahead of the callers queued meanwhile', async () => {
      jest.useFakeTimers();
      const spaced = client({ minIntervalMs: 1_000 });
      const sent: string[] = [];
      const start = Date.now();
      mockGet.mockImplementation(
        (_path: string, config: { params: { q: string } }) => {
          sent.push(`${config.params.q}@${Date.now() - start}`);
          return sent.length === 1
            ? Promise.reject(
                axiosError('Too Many', {
                  status: 429,
                  headers: { 'retry-after': '2' },
                }),
              )
            : Promise.resolve({ data: config.params.q });
        },
      );
      const throttled = spaced.get('/search', { q: 'one' });
      await jest.advanceTimersByTimeAsync(500);
      const queued = spaced.get('/search', { q: 'two' });
      await jest.advanceTimersByTimeAsync(3_000);

      await expect(throttled).resolves.toBe('one');
      await expect(queued).resolves.toBe('two');
      expect(sent).toEqual(['one@0', 'one@2000', 'two@3000']);
    });

    it('does not use up maxRetries while waiting', async () => {
      jest.useFakeTimers();
      mockGet
        .mockRejectedValueOnce(
          axiosError('Too Many', {
            status: 429,
            headers: { 'retry-after': '1' },
          }),
        )
        .mockRejectedValueOnce(axiosError('Bad Gateway', { status: 502 }))
        .mockResolvedValueOnce({ data: 'ok' });

      await expect(
        settle(client({ maxRetries: 1 }).get('/search', {})),
      ).resolves.toBe('ok');
      expect(mockGet).toHaveBeenCalledTimes(3);
    });

    it('waits at most maxThrottleRetries times a call, then fails as rate_limited', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValue(
        axiosError('Too Many', {
          status: 429,
          headers: { 'retry-after': '1' },
        }),
      );

      const error = await settle(
        client({ maxThrottleRetries: 2 }).get('/search', {}),
      );

      expect(error).toMatchObject({
        kind: 'rate_limited',
        status: 429,
        notSent: false,
      });
      expect(mockGet).toHaveBeenCalledTimes(3);
    });

    it('fails as rate_limited when the wait is longer than maxThrottleWaitMs', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValue(
        axiosError('Too Many', {
          status: 429,
          headers: { 'retry-after': '31' },
        }),
      );

      const error = await settle(client().get('/search', {}));

      expect(error).toMatchObject({
        kind: 'rate_limited',
        retryAfterMs: 31_000,
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /search rate limit exceeded (HTTP 429); requests paused for 31000ms',
      );
    });

    it('waits only when the wait leaves THROTTLE_RETRY_MARGIN_MS before the deadline for the retry', async () => {
      expect(THROTTLE_RETRY_MARGIN_MS).toBe(5_000);
      jest.useFakeTimers();
      const throttled = axiosError('Too Many', {
        status: 429,
        headers: { 'retry-after': '5' },
      });
      mockGet
        .mockRejectedValueOnce(throttled)
        .mockRejectedValueOnce(throttled)
        .mockResolvedValueOnce({ data: 'ok' });

      const tooClose = await settle(
        client().get(
          '/search',
          {},
          { deadline: Date.now() + 5_000 + THROTTLE_RETRY_MARGIN_MS },
        ),
      );
      // Failed at once: no wait, no retry.
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalledWith(
        expect.stringContaining('and retrying'),
      );
      const inTime = await settle(
        client().get(
          '/search',
          {},
          { deadline: Date.now() + 5_000 + THROTTLE_RETRY_MARGIN_MS + 1 },
        ),
      );

      expect(tooClose).toMatchObject({ kind: 'rate_limited' });
      expect(inTime).toBe('ok');
      expect(mockGet).toHaveBeenCalledTimes(3);
    });

    it('stops waiting, sending nothing more, when the signal is aborted', async () => {
      jest.useFakeTimers();
      const controller = new AbortController();
      mockGet
        .mockRejectedValueOnce(
          axiosError('Too Many', {
            status: 429,
            headers: { 'retry-after': '10' },
          }),
        )
        .mockResolvedValue({ data: 'ok' });

      const pending = client()
        .get('/search', {}, { signal: controller.signal })
        .catch((e) => e);
      await jest.advanceTimersByTimeAsync(1_000);
      controller.abort();

      expect(await pending).toMatchObject({
        kind: 'timeout',
        message: 'Board API request was aborted',
        notSent: false,
      });
      await jest.advanceTimersByTimeAsync(10_000);
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('waits out a 503 with a Retry-After header', async () => {
      jest.useFakeTimers();
      mockGet
        .mockRejectedValueOnce(
          axiosError('Unavailable', {
            status: 503,
            headers: { 'retry-after': '3' },
          }),
        )
        .mockResolvedValue({ data: 'ok' });

      const pending = client({ maxRetries: 0 }).get('/search', {});
      await jest.advanceTimersByTimeAsync(2_999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);

      await expect(pending).resolves.toBe('ok');
      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /search throttled (HTTP 503); waiting 3000ms and retrying',
      );
    });

    it("follows the provider's verdict and its wait", async () => {
      jest.useFakeTimers();
      const data = { error: { code: 'slow-down' } };
      const classifyFailure = jest.fn(
        (failure: FailedResponse): FailureVerdict | undefined =>
          failure.status === 400
            ? { kind: 'throttled', waitMs: 1_500 }
            : undefined,
      );
      mockGet
        .mockRejectedValueOnce(
          axiosError('Bad Request', {
            status: 400,
            data,
            headers: { ratelimit: '"per-minute";r=0;t=2' },
          }),
        )
        .mockResolvedValue({ data: 'ok' });

      const pending = client({ classifyFailure }).get('/search', {});
      await jest.advanceTimersByTimeAsync(1_499);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);

      await expect(pending).resolves.toBe('ok');
      expect(classifyFailure).toHaveBeenCalledWith({
        status: 400,
        data,
        headers: { ratelimit: '"per-minute";r=0;t=2' },
      });
    });

    it('falls back to the defaults when the provider has no verdict', async () => {
      jest.useFakeTimers();
      const classifyFailure = jest.fn(() => undefined);
      mockGet
        .mockRejectedValueOnce(
          axiosError('Too Many', {
            status: 429,
            headers: { 'retry-after': '1' },
          }),
        )
        .mockRejectedValueOnce(axiosError('Bad Gateway', { status: 502 }))
        .mockResolvedValueOnce({ data: 'ok' });

      await expect(
        settle(client({ classifyFailure }).get('/search', {})),
      ).resolves.toBe('ok');
      expect(classifyFailure).toHaveBeenCalledTimes(2);
      expect(mockGet).toHaveBeenCalledTimes(3);
    });
  });

  describe('allowance and quota', () => {
    /** SerpApi's reading of its own 429s. */
    function serpApiVerdict(until: number) {
      return (failure: FailedResponse): FailureVerdict | undefined =>
        failure.status === 429 &&
        /run out of searches/i.test(
          String((failure.data as { error?: unknown } | undefined)?.error),
        )
          ? { kind: 'quota_exhausted', reason: 'run out of searches', until }
          : undefined;
    }

    const outOfSearches = () =>
      axiosError('Too Many', {
        status: 429,
        data: { error: 'Your account has run out of searches.' },
      });

    it('sends nothing while the allowance is closed', async () => {
      const allowance = allowanceGate();
      allowance.pauseUntil(Date.now() + HOUR, 'monthly searches used up');

      const refused = [
        await client({ allowance })
          .get('/search', {})
          .catch((e) => e),
        await client({ allowance })
          .post('/search', {})
          .catch((e) => e),
      ];

      for (const error of refused) {
        expect(error).toBeInstanceOf(JobProviderError);
        expect(error).toMatchObject({
          provider: 'board',
          kind: 'quota_exhausted',
          notSent: true,
        });
      }
      expect(mockGet).not.toHaveBeenCalled();
      expect(mockPost).not.toHaveBeenCalled();
    });

    it('sends nothing for a call that was queued when the allowance closed', async () => {
      jest.useFakeTimers();
      const allowance = allowanceGate();
      const spaced = client({ allowance, minIntervalMs: 1_000 });
      mockGet.mockResolvedValue({ data: 'ok' });
      await spaced.get('/search', { q: 'one' });

      // Its turn is one interval after the first request.
      const queued = spaced.get('/search', { q: 'two' }).catch((e) => e);
      await jest.advanceTimersByTimeAsync(500);
      allowance.pauseUntil(Date.now() + HOUR, 'monthly searches used up');
      await jest.advanceTimersByTimeAsync(500);

      const error = await queued;
      expect(error).toBeInstanceOf(JobProviderError);
      expect(error).toMatchObject({
        provider: 'board',
        kind: 'quota_exhausted',
        notSent: true,
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('pauses the allowance until the refill time on a quota_exhausted verdict, never retrying', async () => {
      const allowance = allowanceGate();
      const renewal = Date.now() + 10 * 24 * HOUR;
      mockGet.mockRejectedValue(outOfSearches());
      const metered = client({
        allowance,
        classifyFailure: serpApiVerdict(renewal),
        maxRetries: 3,
      });

      const error = await metered.get('/search.json', {}).catch((e) => e);
      const later = await metered.get('/search.json', {}).catch((e) => e);

      expect(error).toMatchObject({ kind: 'quota_exhausted', notSent: false });
      expect(later).toMatchObject({ kind: 'quota_exhausted', notSent: true });
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(allowance.isOpen(renewal - 1)).toBe(false);
      expect(allowance.isOpen(renewal)).toBe(true);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'Board API: run out of searches; searches paused until',
        ),
      );
    });

    it('fails a quota_exhausted verdict without an allowance, logging it', async () => {
      mockGet.mockRejectedValue(outOfSearches());

      const error = await client({
        classifyFailure: serpApiVerdict(Date.now() + HOUR),
      })
        .get('/search.json', {})
        .catch((e) => e);

      expect(error).toMatchObject({
        kind: 'quota_exhausted',
        status: 429,
        message: 'Board API allowance used up: run out of searches',
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /search.json allowance used up (HTTP 429): run out of searches',
      );
    });

    it('pauses the allowance quietly for a used-up rate window (a wait of 5 minutes or more)', async () => {
      const allowance = allowanceGate();
      const window = 2 * HOUR;
      mockGet.mockRejectedValue(axiosError('Too Many', { status: 429 }));
      const verdict = (): FailureVerdict => ({
        kind: 'throttled',
        waitMs: window,
      });

      const error = await client({ allowance, classifyFailure: verdict })
        .get('/search', {})
        .catch((e) => e);

      expect(error).toMatchObject({ kind: 'quota_exhausted' });
      expect(allowance.isOpen(Date.now() + window - 1_000)).toBe(false);
      expect(allowance.isOpen(Date.now() + window + 1_000)).toBe(true);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'Board API: rate window used up; searches paused until',
        ),
      );
    });

    it('fails a 503 with a Retry-After of 5 minutes or more as rate_limited, even with an allowance', async () => {
      const allowance = allowanceGate();
      mockGet.mockRejectedValue(
        axiosError('Service Unavailable', {
          status: 503,
          headers: { 'retry-after': '3600' },
        }),
      );

      const error = await client({ allowance, maxRetries: 0 })
        .get('/search', {})
        .catch((e) => e);

      expect(error).toMatchObject({ kind: 'rate_limited', status: 503 });
      expect(allowance.isOpen()).toBe(true);
      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /search rate limit exceeded (HTTP 503); requests paused for 600000ms',
      );
    });

    it('pauses the allowance quietly for a plain 429 with a Retry-After of 5 minutes or more', async () => {
      const allowance = allowanceGate();
      mockGet.mockRejectedValue(
        axiosError('Too Many', {
          status: 429,
          headers: { 'retry-after': '3600' },
        }),
      );

      const error = await client({ allowance })
        .get('/search', {})
        .catch((e) => e);

      expect(error).toMatchObject({ kind: 'quota_exhausted' });
      expect(allowance.isOpen()).toBe(false);
    });

    it('fails a shorter throttle that is not waited out as rate_limited, even with an allowance', async () => {
      const allowance = allowanceGate();
      mockGet.mockRejectedValue(axiosError('Too Many', { status: 429 }));

      const error = await client({
        allowance,
        classifyFailure: () => ({ kind: 'throttled', waitMs: 60_000 }),
      })
        .get('/search', {})
        .catch((e) => e);

      expect(error).toMatchObject({ kind: 'rate_limited' });
      expect(allowance.isOpen()).toBe(true);
    });

    it('fails a used-up rate window as rate_limited without an allowance, pausing requests at most maxRateLimitPauseMs', async () => {
      mockGet.mockRejectedValue(axiosError('Too Many', { status: 429 }));

      const error = await client({
        classifyFailure: () => ({ kind: 'throttled', waitMs: 2 * HOUR }),
      })
        .get('/search', {})
        .catch((e) => e);

      expect(error).toMatchObject({ kind: 'rate_limited' });
      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /search rate limit exceeded (HTTP 429); requests paused for 600000ms',
      );
    });
  });

  describe('failure log lines', () => {
    it('name the request path but never the parameters', async () => {
      mockGet.mockRejectedValue(
        axiosError('Bad Request', { status: 400, params: { q: 'secret q' } }),
      );

      const error = await client()
        .get('/active-ats', { q: 'secret q' })
        .catch((e) => e);

      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /active-ats error: HTTP 400: Bad Request',
      );
      expect((error as Error).message).toBe(
        'Board API error: HTTP 400: Bad Request',
      );
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('secret q');
    });

    it('add the reason a 4xx body gives, blanking sensitive values out', async () => {
      const params = { q: 'react', key: 'k-123' };
      mockGet.mockRejectedValue(
        axiosError('Unprocessable', {
          status: 422,
          data: { error: { title: 'Bad filter for k-123' } },
          params,
        }),
      );

      await client({ sensitiveParams: ['key'] })
        .get('/search', params)
        .catch(() => undefined);

      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /search error: HTTP 422: Unprocessable (Bad filter for [redacted])',
      );
    });

    it('add no reason for a 5xx', async () => {
      mockGet.mockRejectedValue(
        axiosError('Bad Gateway', {
          status: 502,
          data: { message: 'upstream down' },
        }),
      );

      await client({ maxRetries: 0 })
        .get('/search', {})
        .catch(() => undefined);

      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /search error: HTTP 502: Bad Gateway',
      );
    });

    it('blank the secrets out of every message and log line', async () => {
      const secret = 'ts-secret-123';
      mockPost.mockRejectedValue(
        axiosError(`Bad Request for ${secret}`, {
          status: 400,
          data: { error: { title: `Invalid token ${secret}` } },
        }),
      );

      const error = await client({ secretValues: () => [secret, ''] })
        .post('/search', {})
        .catch((e) => e);

      expect((error as Error).message).toBe(
        'Board API error: HTTP 400: Bad Request for [redacted]',
      );
      expect(logger.warn).toHaveBeenCalledWith(
        'Board API /search error: HTTP 400: Bad Request for [redacted] (Invalid token [redacted])',
      );
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(secret);
    });

    describe('when a 4xx body echoes a secret across the 200-character cut of its reason', () => {
      const secret = 'sk-live-9fQ2xW7mZ4kP1vR8tY3nB6cJ0hL5gD2sA7eU4iO1';
      // The secret starts at character 160 and ends past 200.
      const echoed = `${'Rejected filter value: '.padEnd(160, '.')}${secret} was not accepted`;

      /** TheirStack's reading of a 402: credits used up, with the body's reason. */
      const creditsUsedUp = ({
        status,
        data,
      }: FailedResponse): FailureVerdict | undefined =>
        status === 402
          ? {
              kind: 'quota_exhausted',
              reason: `API credits used up: ${refusalReason(data)}`,
            }
          : undefined;

      it.each<[string, number, unknown, Partial<ProviderHttpClientConfig>]>([
        ['a refusal', 403, { message: echoed }, { refusalStatuses: [403] }],
        ['any other 4xx', 422, { error: { title: echoed } }, {}],
        [
          'a quota_exhausted verdict (a TheirStack 402)',
          402,
          { error: { code: 'E-020', title: echoed } },
          { classifyFailure: creditsUsedUp },
        ],
      ])(
        'leave no part of it in the message or the log lines (%s)',
        async (_case, status, data, overrides) => {
          mockGet.mockRejectedValue(
            axiosError(`Request failed with status code ${status}`, {
              status,
              data,
            }),
          );

          const error = await client({
            secretValues: () => [secret],
            ...overrides,
          })
            .get('/search', {})
            .catch((e) => e);

          expect(error).toMatchObject({ status });
          const seen = [
            (error as Error).message,
            ...logger.warn.mock.calls.map(([line]) => String(line)),
          ].join('\n');
          expect(seen).toContain('[redacted]');
          for (const run of runsOf(secret)) {
            expect(seen).not.toContain(run);
          }
        },
      );
    });

    it('stay out of the logs for an expected status, which still fails', async () => {
      mockGet.mockRejectedValue(
        axiosError('Not Found', { status: 404, data: { message: 'No board' } }),
      );

      const error = await client({ expectedStatuses: [404] })
        .get('/v1/boards/acme/jobs', {})
        .catch((e) => e);

      expect(error).toMatchObject({ kind: 'http', status: 404 });
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('abort and deadline', () => {
    it('stops retrying once the signal is aborted', async () => {
      jest.useFakeTimers();
      const controller = new AbortController();
      mockGet.mockImplementation(() => {
        controller.abort();
        return Promise.reject(axiosError('canceled', { code: 'ERR_CANCELED' }));
      });

      const error = await settle(
        client().get('/search', {}, { signal: controller.signal }),
      );

      expect(error).toMatchObject({
        kind: 'timeout',
        message: 'Board API request was aborted',
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('refuses a request that could not start before its deadline', async () => {
      jest.useFakeTimers();
      const spaced = client({ minIntervalMs: 2000 });
      mockGet.mockResolvedValue({ data: 'ok' });
      await spaced.get('/search', {});

      const refused = await spaced
        .get('/search', {}, { deadline: Date.now() + 1000 })
        .catch((e) => e);

      expect((refused as JobProviderError).kind).toBe('timeout');
      expect((refused as JobProviderError).notSent).toBe(true);
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('is not "not sent" once a request went out', async () => {
      jest.useFakeTimers();
      const spaced = client({ minIntervalMs: 5_000, retryDelayMs: 0 });
      mockGet.mockRejectedValue(axiosError('Bad Gateway', { status: 502 }));

      const error = await settle(
        spaced.get('/search', {}, { deadline: Date.now() + 1_000 }),
      );

      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(error).toMatchObject({ kind: 'timeout', notSent: false });
    });
  });

  describe('refusals', () => {
    it('fails a refusal status as not_configured with the reason from the body', async () => {
      mockGet.mockRejectedValue(
        axiosError('Forbidden', {
          status: 403,
          data: { detail: 'Plan does not include this endpoint' },
        }),
      );

      const error = await client({ refusalStatuses: [401, 403] })
        .get('/search', {})
        .catch((e) => e);

      expect(error).toMatchObject({
        kind: 'not_configured',
        status: 403,
        message:
          'Board API refused the request (HTTP 403): Plan does not include this endpoint',
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('logs each refusal reason once when asked to', async () => {
      mockGet.mockRejectedValue(
        axiosError('Forbidden', { status: 403, data: 'Undeclared referrer' }),
      );
      const refusing = client({
        refusalStatuses: [403],
        logRefusalsOnce: true,
      });

      await refusing.get('/search', {}).catch(() => undefined);
      await refusing.get('/search', {}).catch(() => undefined);

      expect(logger.warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('sensitive parameters', () => {
    it('keeps their values out of errors, causes and logs', async () => {
      jest.useFakeTimers();
      const params = { q: 'react', user_ip: '203.0.113.7', user_agent: 'UA/1' };
      const failures = [
        axiosError('first 203.0.113.7', { status: 502, params }),
        axiosError('Refused 203.0.113.7 UA/1', {
          status: 403,
          data: 'Bad user 203.0.113.7 UA/1',
          params,
        }),
      ];
      mockGet
        .mockRejectedValueOnce(failures[0])
        .mockRejectedValueOnce(failures[1]);

      const error = await settle(
        client({
          refusalStatuses: [403],
          sensitiveParams: ['user_ip', 'user_agent'],
        }).get('/search', params),
      );

      expect(error).toBeInstanceOf(JobProviderError);
      expect((error as Error).cause).toBeUndefined();
      const seen = inspect(error, { depth: 20, showHidden: true });
      expect(seen).not.toContain('203.0.113.7');
      expect(seen).not.toContain('UA/1');
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(
        '203.0.113.7',
      );
    });

    it.each<[string, Error, Partial<ProviderHttpClientConfig>]>([
      ['an HTTP error', axiosError('Bad Request', { status: 400 }), {}],
      [
        'a refusal',
        axiosError('Unauthorized', {
          status: 401,
          data: { detail: 'Invalid token' },
        }),
        { refusalStatuses: [401] },
      ],
      [
        'a timeout',
        axiosError('timeout of 15000ms exceeded', { code: 'ECONNABORTED' }),
        {},
      ],
      [
        'a long throttle',
        axiosError('Too Many Requests', {
          status: 429,
          headers: { 'retry-after': '3600' },
        }),
        {},
      ],
      [
        'a used-up allowance',
        axiosError('Payment Required', { status: 402 }),
        {
          classifyFailure: () => ({
            kind: 'quota_exhausted',
            reason: 'credits used up',
          }),
        },
      ],
    ])(
      'keeps no cause when request headers are configured (%s), so credentials stay out',
      async (_case, failure, overrides) => {
        jest.useFakeTimers();
        Object.assign(failure, {
          config: { headers: { Authorization: 'Bearer secret-key' } },
        });
        mockPost.mockRejectedValue(failure);

        const error = await settle(
          client({
            requestHeaders: () => ({ Authorization: 'Bearer secret-key' }),
            ...overrides,
          }).post('/v1/jobs/search', { job_title_or: ['react'] }),
        );

        expect(error).toBeInstanceOf(JobProviderError);
        expect((error as Error).cause).toBeUndefined();
        expect(inspect(error, { depth: 20, showHidden: true })).not.toContain(
          'secret-key',
        );
      },
    );

    it('keeps the cause when no parameter is sensitive and no header is configured', async () => {
      const failure = axiosError('Bad Request', { status: 400 });
      mockGet.mockRejectedValue(failure);

      const error = await client()
        .get('/search', {})
        .catch((e) => e);

      expect((error as Error).cause).toBe(failure);
    });
  });
});

describe('refusalReason', () => {
  it.each([
    ['Missing param user_ip', 'Missing param user_ip'],
    [{ message: ' Undeclared   referrer ' }, 'Undeclared referrer'],
    [{ error: 'Unauthorized' }, 'Unauthorized'],
    [{ title: 'Forbidden', status: 403 }, 'Forbidden'],
    [
      {
        request_id: null,
        error: {
          code: 'E-001',
          title: 'Invalid token',
          description: 'The API key is not valid',
        },
      },
      'Invalid token',
    ],
    [{ error: { code: 'E-001', description: 'Key revoked' } }, 'Key revoked'],
    [{ error: { title: ' ', message: 'Token expired' } }, 'Token expired'],
    [{ message: 'Outer', error: { title: 'Inner' } }, 'Outer'],
    [{ error: { code: 3 } }, undefined],
    [{ code: 3 }, undefined],
    ['', undefined],
    [null, undefined],
  ])('reads %p as %p', (data, expected) => {
    expect(refusalReason(data)).toBe(expected);
  });
});

describe('readNonNegativeInt and hostOf', () => {
  it('reads non-negative integers from the environment', () => {
    expect(readNonNegativeInt(undefined, 5)).toBe(5);
    expect(readNonNegativeInt(' ', 5)).toBe(5);
    expect(readNonNegativeInt('2.9', 5)).toBe(2);
    expect(readNonNegativeInt('-1', 5)).toBe(5);
    expect(readNonNegativeInt('soon', 5)).toBe(5);
  });

  it('reads the lowercase host of a URL', () => {
    expect(hostOf('https://Jobicy.com/jobs/1')).toBe('jobicy.com');
    expect(hostOf('not a url')).toBeUndefined();
  });
});
