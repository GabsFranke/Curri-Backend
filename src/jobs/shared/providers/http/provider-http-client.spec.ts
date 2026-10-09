import axios from 'axios';
import { inspect } from 'util';
import { LoggerService } from '../../../../logger/logger.service';
import { JobProviderError } from '../../errors/job-errors';
import {
  PROVIDER_USER_AGENT,
  ProviderHttpClient,
  ProviderHttpClientConfig,
  hostOf,
  readNonNegativeInt,
  refusalReason,
} from './provider-http-client';

// Mock axios: no request leaves the test.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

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

/** Settles a promise while fake timers drive retries and pauses. */
async function settle(promise: Promise<unknown>): Promise<unknown> {
  const settled = promise.catch((error: unknown) => error);
  await jest.runAllTimersAsync();
  return settled;
}

describe('ProviderHttpClient', () => {
  let mockGet: jest.Mock;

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

  beforeEach(() => {
    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );
    logger.warn.mockClear();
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
    it('pauses every request for its Retry-After and fails queued callers fast', async () => {
      jest.useFakeTimers();
      const spaced = client({ minIntervalMs: 1000 });
      mockGet
        .mockRejectedValueOnce(
          axiosError('Too Many', {
            status: 429,
            headers: { 'retry-after': '30' },
          }),
        )
        .mockResolvedValue({ data: 'ok' });

      const first = spaced.get('/search', { q: 'one' }).catch((e) => e);
      const queued = spaced.get('/search', { q: 'two' }).catch((e) => e);
      await jest.advanceTimersByTimeAsync(0);

      expect(((await first) as JobProviderError).kind).toBe('rate_limited');
      expect(((await queued) as JobProviderError).kind).toBe('rate_limited');
      expect(mockGet).toHaveBeenCalledTimes(1);

      const impatient = await spaced
        .get('/search', {}, { deadline: Date.now() + 10_000 })
        .catch((e) => e);
      expect((impatient as JobProviderError).kind).toBe('rate_limited');
      expect((impatient as JobProviderError).notSent).toBe(true);
      expect((await first) as JobProviderError).toMatchObject({
        notSent: false,
      });

      const later = spaced.get('/search', {});
      await jest.advanceTimersByTimeAsync(29_999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await expect(later).resolves.toBe('ok');
    });
  });

  describe('per-client rate-limit pause', () => {
    it('uses its own default and cap for Retry-After', async () => {
      jest.useFakeTimers();
      const paced = client({
        rateLimitPauseMs: 5_000,
        maxRateLimitPauseMs: 20_000,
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

    it('keeps the cause when no parameter is sensitive', async () => {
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
