import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import { inspect } from 'util';
import { JobProviderError } from '../../errors/job-errors';
import { DEFAULT_QUOTA_RECHECK_MS } from '../provider-allowance';
import { INDEED_PAGING, IndeedProvider } from './indeed.provider';
import {
  DEFAULT_OPENWEBNINJA_QUERY_TTL_MS,
  OPENWEBNINJA_REQUEST_TIMEOUT_MS,
  openWebNinjaVerdict,
  postedWindow,
} from './openwebninja.provider';

// Mock axios: OpenWeb Ninja is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const mockWarn = jest.fn();
const mockLog = jest.fn();
const mockDebug = jest.fn();
jest.mock('../../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: mockLog,
    error: jest.fn(),
    debug: mockDebug,
    verbose: jest.fn(),
  })),
}));

const KEY = 'ak_test-openwebninja-key-0123456789';
const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-10-20T12:00:00Z');

type SearchResponse = {
  status: string;
  data: Array<Record<string, unknown>>;
};

/**
 * A real `GET /realtime-indeed-data/search` answer (2026-10-20,
 * "desarrollador" in Argentina), three jobs, descriptions cut short.
 */
const INDEED_AR = JSON.parse(
  readFileSync(
    join(__dirname, '..', 'fixtures', 'openwebninja-indeed-ar.json'),
    'utf8',
  ),
) as SearchResponse;

/** The answer of a search that matched nothing. */
const EMPTY = { status: 'OK', request_id: 'r', parameters: {}, data: [] };

/** One job based on a real one, with overrides. */
function job(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...INDEED_AR.data[0], ...overrides };
}

function response(jobs: unknown[]) {
  return { data: { ...EMPTY, data: jobs } };
}

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(
  message: string,
  options: {
    status?: number;
    code?: string;
    data?: unknown;
    headers?: Record<string, string>;
  },
): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    code: options.code,
    // An AxiosError carries the request, its key header included.
    config: { headers: { 'x-api-key': KEY } },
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

/** OpenWeb Ninja's error body: `{ status: 'ERROR', error: { message, code } }`. */
function errorBody(message: string, code: number) {
  return { status: 'ERROR', request_id: 'r', error: { message, code } };
}

/** Settles a promise while fake timers drive throttle waits. */
async function settleWithTimers(promise: Promise<unknown>): Promise<unknown> {
  const settled = promise.catch((error: unknown) => error);
  await jest.runAllTimersAsync();
  return settled;
}

/** Every line logged at any level, as one string. */
function allLogs(): string {
  return JSON.stringify([
    mockWarn.mock.calls,
    mockLog.mock.calls,
    mockDebug.mock.calls,
  ]);
}

describe('postedWindow', () => {
  it.each([
    [0, 'today'],
    [1, 'today'],
    [2, '3days'],
    [3, '3days'],
    [7, 'week'],
    [14, 'month'],
    [30, 'month'],
    [31, 'all'],
    [60, 'all'],
  ])('reads %i days as %s', (days, window) => {
    expect(postedWindow(days)).toBe(window);
  });
});

describe('openWebNinjaVerdict', () => {
  it('reads a 429 as a used-up quota, with the reason given', () => {
    expect(
      openWebNinjaVerdict({
        status: 429,
        data: errorBody(
          'You have exceeded the MONTHLY quota for Requests',
          429,
        ),
        headers: {},
      }),
    ).toEqual({
      kind: 'quota_exhausted',
      reason:
        'request quota used up: You have exceeded the MONTHLY quota for Requests',
    });
    expect(
      openWebNinjaVerdict({ status: 429, data: undefined, headers: {} }),
    ).toEqual({ kind: 'quota_exhausted', reason: 'request quota used up' });
  });

  it('reads a 429 that names a rate limit as a throttle', () => {
    for (const message of [
      'Rate limit exceeded',
      'Too many requests, slow down',
      'Max 5 requests per second',
    ]) {
      expect(
        openWebNinjaVerdict({
          status: 429,
          data: errorBody(message, 429),
          headers: {},
        }),
      ).toEqual({ kind: 'throttled' });
    }
  });

  it('reads a 429 that names the quota as a used-up quota, even with a rate limit', () => {
    expect(
      openWebNinjaVerdict({
        status: 429,
        data: errorBody('Quota exhausted or rate limit hit', 429),
        headers: {},
      }),
    ).toEqual({
      kind: 'quota_exhausted',
      reason: 'request quota used up: Quota exhausted or rate limit hit',
    });
  });

  it('leaves every other status to the HTTP client', () => {
    expect(
      openWebNinjaVerdict({
        status: 403,
        data: errorBody('Not subscribed', 403),
        headers: {},
      }),
    ).toBeUndefined();
  });
});

describe('OpenWebNinjaProvider (through IndeedProvider)', () => {
  let provider: IndeedProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.OPENWEBNINJA_API_KEY = KEY;
    delete process.env.OPENWEBNINJA_QUERY_TTL_MS;
    delete process.env.JOBS_MAX_POSTING_AGE_DAYS;
    delete process.env.JOBS_PROVIDER_QUOTA_RECHECK_MS;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.OPENWEBNINJA_MIN_INTERVAL_MS = '0';
    jest.useFakeTimers({ now: NOW });
    mockWarn.mockClear();
    mockLog.mockClear();
    mockDebug.mockClear();

    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new IndeedProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  const searchAr = (page = 1) =>
    provider.searchPage(
      { query: 'desarrollador', filters: { country: 'AR' } },
      { page },
    );

  /** The query parameters of the `index`th GET. */
  const sentParams = (index = 0) =>
    (mockGet.mock.calls[index][1] as { params: Record<string, string> }).params;

  describe('configuration', () => {
    it('is metered: off the public board, no attribution, no syndication', () => {
      expect(provider.source).toBe('indeed');
      expect(provider.metered).toBe(true);
      expect(provider.publicBoard).toBe(false);
      expect(provider.syndicationAllowed).toBe(false);
      expect(provider).not.toHaveProperty('attributionName');
    });

    it('supports the country and remote search filters, 10 jobs a page, at most 3 pages', () => {
      expect(provider.supportedSearchFilters).toEqual(['country', 'remote']);
      expect(provider.paging).toBe(INDEED_PAGING);
      expect(INDEED_PAGING).toEqual({ pageSize: 10, maxPages: 3 });
    });

    it('calls api.openwebninja.com with a descriptive User-Agent and a 28 s timeout', () => {
      expect(OPENWEBNINJA_REQUEST_TIMEOUT_MS).toBe(28_000);
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://api.openwebninja.com',
        timeout: 28_000,
        headers: {
          'User-Agent': expect.stringContaining('Curri'),
          Accept: 'application/json',
        },
      });
    });

    it('keeps query-log entries 24 hours unless OPENWEBNINJA_QUERY_TTL_MS says otherwise', () => {
      expect(provider.queryLogTtlMs).toBe(DEFAULT_OPENWEBNINJA_QUERY_TTL_MS);
      expect(DEFAULT_OPENWEBNINJA_QUERY_TTL_MS).toBe(24 * HOUR);

      process.env.OPENWEBNINJA_QUERY_TTL_MS = '3600000';
      expect(new IndeedProvider().queryLogTtlMs).toBe(HOUR);
    });

    it('has no single-job lookup', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
    });

    it('fails as not_configured, sending nothing, without OPENWEBNINJA_API_KEY', async () => {
      delete process.env.OPENWEBNINJA_API_KEY;
      const unconfigured = new IndeedProvider();

      const error = await unconfigured
        .search({ query: 'developer' })
        .catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('not_configured');
      expect(mockGet).not.toHaveBeenCalled();
      expect(mockWarn).toHaveBeenCalledWith(
        'OPENWEBNINJA_API_KEY is not set: Indeed (OpenWeb Ninja) calls are disabled',
      );
    });
  });

  describe('search request', () => {
    it('GETs the search path with the key as x-api-key and a month window', async () => {
      mockGet.mockResolvedValueOnce({ data: EMPTY });

      await provider.search({ query: '  developer ' });

      expect(mockGet).toHaveBeenCalledWith('/realtime-indeed-data/search', {
        params: { query: 'developer', page: '1', date_posted: 'month' },
        signal: undefined,
        headers: { 'x-api-key': KEY },
      });
    });

    it('reads the window from JOBS_MAX_POSTING_AGE_DAYS', async () => {
      process.env.JOBS_MAX_POSTING_AGE_DAYS = '7';
      mockGet.mockResolvedValueOnce({ data: EMPTY });

      await new IndeedProvider().search({ query: 'developer' });

      expect(sentParams()).toMatchObject({ date_posted: 'week' });
    });

    it('sends nothing for a blank query', async () => {
      await expect(
        provider.searchPage({ query: '   ' }, { page: 1 }),
      ).resolves.toEqual({ listings: [], hasMore: false });
      expect(mockGet).not.toHaveBeenCalled();
    });

    it('ignores a Location that is not an ISO code', async () => {
      mockGet.mockResolvedValueOnce({ data: EMPTY });

      await provider.search({
        query: 'developer',
        filters: { country: 'Argentina' },
      });

      expect(sentParams()).not.toHaveProperty('country');
    });

    it('logs an empty answer with its query and country', async () => {
      mockGet.mockResolvedValueOnce({ data: EMPTY });
      mockGet.mockResolvedValueOnce({ data: EMPTY });

      await searchAr();
      await provider.searchPage({ query: 'developer' }, { page: 2 });

      expect(mockLog).toHaveBeenCalledWith(
        'Indeed (OpenWeb Ninja): no results for "desarrollador" in AR (page 1)',
      );
      expect(mockLog).toHaveBeenCalledWith(
        'Indeed (OpenWeb Ninja): no results for "developer" without a Location (page 2)',
      );
    });

    it('never logs the key or the request headers', async () => {
      mockGet.mockResolvedValueOnce({ data: INDEED_AR });
      await searchAr();
      mockGet.mockRejectedValue(
        axiosError('Request failed with status code 500', { status: 500 }),
      );
      const error = await settleWithTimers(provider.search({ query: 'qa' }));

      expect(error).toMatchObject({ kind: 'http', status: 500 });
      expect(mockGet).toHaveBeenCalledTimes(3);
      expect(allLogs()).not.toContain(KEY);
      expect(allLogs()).not.toContain('x-api-key');
      expect(inspect(error, { depth: 20, showHidden: true })).not.toContain(
        KEY,
      );
    });
  });

  describe('pages', () => {
    it('has more after a full page, with the newest posting date of the page', async () => {
      const full = Array.from({ length: 10 }, (_, n) =>
        job({
          job_id: `id-${n}`,
          job_posted_at_datetime_utc: `2026-10-${String(10 + n)}T00:00:00.000Z`,
        }),
      );
      mockGet.mockResolvedValueOnce(response(full));

      const page = await searchAr(2);

      expect(sentParams()).toMatchObject({ page: '2' });
      expect(page.listings).toHaveLength(10);
      expect(page.hasMore).toBe(true);
      expect(page.newestPostedAt).toEqual(new Date('2026-10-19T00:00:00.000Z'));
    });

    it('has no more after a short page, and never goes past page 3', async () => {
      mockGet.mockResolvedValueOnce({ data: INDEED_AR });

      await expect(searchAr()).resolves.toMatchObject({ hasMore: false });
      await expect(searchAr(4)).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('keeps one listing per id', async () => {
      mockGet.mockResolvedValueOnce(response([job(), job(), job()]));

      const { listings } = await searchAr();

      expect(listings).toHaveLength(1);
    });
  });

  describe('quota and throttles', () => {
    it('pauses for the recheck wait on a 429, sending nothing meanwhile', async () => {
      mockGet.mockRejectedValue(
        axiosError('Request failed with status code 429', {
          status: 429,
          data: errorBody('Quota exhausted', 429),
        }),
      );

      const error = await searchAr().catch((e: unknown) => e);
      const next = await searchAr().catch((e: unknown) => e);

      expect(error).toBeInstanceOf(JobProviderError);
      expect((error as JobProviderError).kind).toBe('quota_exhausted');
      expect(next).toMatchObject({ kind: 'quota_exhausted', notSent: true });
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledWith(
        `Indeed (OpenWeb Ninja): request quota used up: Quota exhausted; searches paused until ${new Date(NOW + DEFAULT_QUOTA_RECHECK_MS).toISOString()}`,
      );
      expect(provider.canSearch({ query: 'developer' })).toBe(false);
      jest.setSystemTime(NOW + DEFAULT_QUOTA_RECHECK_MS);
      expect(provider.canSearch({ query: 'developer' })).toBe(true);
    });

    it('waits out a 429 that names a rate limit and retries', async () => {
      mockGet
        .mockRejectedValueOnce(
          axiosError('Request failed with status code 429', {
            status: 429,
            data: errorBody('Rate limit exceeded', 429),
            headers: { 'retry-after': '1' },
          }),
        )
        .mockResolvedValueOnce({ data: INDEED_AR });

      const result = await settleWithTimers(searchAr());

      expect(result).toMatchObject({ hasMore: false });
      expect(mockGet).toHaveBeenCalledTimes(2);
      expect(mockWarn).toHaveBeenCalledWith(
        'Indeed (OpenWeb Ninja) /realtime-indeed-data/search throttled (HTTP 429); waiting 1000ms and retrying',
      );
      expect(provider.canSearch()).toBe(true);
    });
  });

  describe('retries', () => {
    it('sends no second request after a timeout', async () => {
      mockGet.mockRejectedValue(
        axiosError('timeout of 28000ms exceeded', { code: 'ECONNABORTED' }),
      );

      const error = await settleWithTimers(searchAr());

      expect(error).toMatchObject({ kind: 'timeout' });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('retries a 5xx once', async () => {
      mockGet
        .mockRejectedValueOnce(
          axiosError('Request failed with status code 503', { status: 503 }),
        )
        .mockResolvedValueOnce({ data: INDEED_AR });

      const result = await settleWithTimers(searchAr());

      expect(result).toMatchObject({ hasMore: false });
      expect(mockGet).toHaveBeenCalledTimes(2);
    });
  });

  describe('request spacing', () => {
    it('starts requests a second apart by default', async () => {
      delete process.env.OPENWEBNINJA_MIN_INTERVAL_MS;
      const spaced = new IndeedProvider();
      mockGet.mockResolvedValue({ data: EMPTY });

      const first = spaced.search({ query: 'one' });
      const second = spaced.search({ query: 'two' });

      await jest.advanceTimersByTimeAsync(0);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockGet).toHaveBeenCalledTimes(2);

      await Promise.all([first, second]);
    });
  });

  describe('errors', () => {
    it.each([
      [401, 'Missing or invalid API key.'],
      [403, 'Not subscribed to this API.'],
    ])(
      'fails a %i as not_configured, logging the reason once without the key',
      async (status, message) => {
        mockGet.mockRejectedValue(
          axiosError('Request failed', {
            status,
            data: errorBody(message, status),
          }),
        );

        const error = await searchAr().catch((e: unknown) => e);
        await searchAr().catch((e: unknown) => e);

        expect(error).toMatchObject({ kind: 'not_configured', status });
        expect((error as Error).cause).toBeUndefined();
        expect(mockWarn).toHaveBeenCalledTimes(1);
        expect(mockWarn).toHaveBeenCalledWith(
          `Indeed (OpenWeb Ninja) /realtime-indeed-data/search refused the request (HTTP ${status}): ${message}`,
        );
        expect(provider.canSearch()).toBe(true);
      },
    );

    it('blanks the key out of a reason the body echoes', async () => {
      mockGet.mockRejectedValueOnce(
        axiosError('Request failed with status code 400', {
          status: 400,
          data: errorBody(`Bad request for key ${KEY}`, 400),
        }),
      );

      const error = await searchAr().catch((e: unknown) => e);

      expect(error).toMatchObject({ kind: 'http', status: 400 });
      expect(allLogs()).toContain('[redacted]');
      expect(allLogs()).not.toContain(KEY);
    });

    it('fails http, warning, on a 200 whose status is not OK', async () => {
      mockGet.mockResolvedValueOnce({
        data: errorBody('Temporary error, please try again.', 503),
      });

      const error = await searchAr().catch((e: unknown) => e);

      expect(error).toMatchObject({
        kind: 'http',
        message:
          'Indeed (OpenWeb Ninja) search failed: Temporary error, please try again.',
      });
      expect(mockWarn).toHaveBeenCalledWith(
        'Indeed (OpenWeb Ninja) search failed: Temporary error, please try again.',
      );
    });

    it('blanks the key out of the reason of a 200 whose status is not OK', async () => {
      mockGet.mockResolvedValueOnce({
        data: errorBody(`Key ${KEY} is suspended`, 403),
      });

      const error = await searchAr().catch((e: unknown) => e);

      expect((error as Error).message).toBe(
        'Indeed (OpenWeb Ninja) search failed: Key [redacted] is suspended',
      );
      expect(allLogs()).not.toContain(KEY);
    });

    it('fails invalid_response, warning, when no job of a page can be read', async () => {
      mockGet.mockResolvedValueOnce(
        response([
          job({ job_title: '' }),
          job({ job_id: null }),
          job({ job_apply_link: 'javascript:alert(1)' }),
        ]),
      );

      const error = await searchAr().catch((e: unknown) => e);

      expect(error).toMatchObject({
        kind: 'invalid_response',
        message:
          'Indeed (OpenWeb Ninja): none of the 3 jobs of the page could be read',
      });
      expect(mockDebug).toHaveBeenCalledWith(
        'Indeed (OpenWeb Ninja) job without an id, a title or a usable link skipped',
      );
    });

    it('fails invalid_response when data is not an array', async () => {
      mockGet.mockResolvedValueOnce({ data: { status: 'OK', data: {} } });

      const error = await searchAr().catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('invalid_response');
      expect(mockWarn).toHaveBeenCalledWith(
        'Indeed (OpenWeb Ninja) returned unexpected response structure',
      );
    });
  });
});
