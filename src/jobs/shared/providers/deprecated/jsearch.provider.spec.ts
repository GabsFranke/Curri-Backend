import axios from 'axios';
import {
  JSEARCH_MAX_DESCRIPTION_LENGTH,
  JSearchProvider,
} from './jsearch.provider';
import { SearchQuery } from '../../../types/job.types';
import { JobProviderError } from '../../errors/job-errors';

// Mock axios: the real JSearch API is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({
    get: jest.fn(),
  })),
  isAxiosError: jest.fn(),
}));

// Mock logger to capture warn calls
const mockWarn = jest.fn();
jest.mock('../../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  })),
}));

/** Sample JSearch API response matching the RapidAPI structure */
const mockJSearchSuccessResponse = {
  status: 'OK',
  data: [
    {
      job_id: 'abc123',
      job_title: 'Senior Frontend Developer ',
      employer_name: ' TechCorp Inc. ',
      job_description:
        'We are looking for an experienced frontend developer with expertise in React, TypeScript, and modern web development practices. You will be building high-quality user interfaces...',
      job_apply_link: 'https://example.com/jobs/abc123',
      job_city: 'San Francisco',
      job_state: 'CA',
      job_country: 'US',
      job_is_remote: false,
      job_posted_at_datetime_utc: '2026-06-01T12:00:00.000Z',
      job_min_salary: 120000,
      job_max_salary: 180000,
      job_salary_currency: 'USD',
      job_salary_period: 'YEAR',
      job_employment_type: 'FULLTIME',
    },
    {
      job_id: 'def456',
      job_title: 'Remote Backend Engineer',
      employer_name: 'CloudSoft',
      job_description:
        'Build scalable backend services with Node.js and PostgreSQL.',
      job_apply_link: 'https://example.com/jobs/def456',
      job_city: null,
      job_state: null,
      job_country: 'US',
      job_is_remote: true,
      job_posted_at_datetime_utc: '2026-06-03T08:30:00.000Z',
      job_min_salary: null,
      job_max_salary: null,
      job_salary_currency: null,
      job_salary_period: null,
      job_employment_type: 'CONTRACTOR',
    },
    {
      job_id: '',
      job_title: '',
      employer_name: '',
      job_description: '',
      job_apply_link: '',
      job_city: null,
      job_state: null,
      job_country: null,
      job_is_remote: false,
      job_posted_at_datetime_utc: null,
      job_min_salary: null,
      job_max_salary: null,
      job_salary_currency: null,
      job_employment_type: 'FULLTIME',
    },
  ],
};

const baseSearchQuery: SearchQuery = {
  query: 'frontend developer',
  filters: {
    location: 'San Francisco, CA',
    remote: false,
    datePosted: 'week',
  },
};

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(
  message: string,
  options: { status?: number; code?: string } = {},
): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    code: options.code,
    response:
      options.status === undefined ? undefined : { status: options.status },
  });
}

/**
 * Settles a promise while fake timers drive the retry backoff, returning the
 * rejection reason (or the resolved value) without leaving it unhandled.
 */
async function settleWithTimers(promise: Promise<unknown>): Promise<unknown> {
  const settled = promise.catch((error: unknown) => error);
  await jest.runAllTimersAsync();
  return settled;
}

function singleJobResponse(overrides: Record<string, unknown>) {
  return {
    data: {
      status: 'OK',
      data: [{ ...mockJSearchSuccessResponse.data[0], ...overrides }],
    },
  };
}

describe('JSearchProvider', () => {
  let provider: JSearchProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.JSEARCH_API_KEY = 'test-api-key';
    process.env.JSEARCH_API_HOST = 'jsearch.p.rapidapi.com';
    // Request spacing has its own tests; keep the rest immediate.
    process.env.JSEARCH_MIN_INTERVAL_MS = '0';

    mockWarn.mockClear();

    // Create fresh mock for each test
    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new JSearchProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  // ─── Constructor & Configuration ──────────────────────────────

  describe('constructor', () => {
    it('should use environment variables for API key and host', () => {
      process.env.JSEARCH_API_KEY = 'my-custom-key';
      process.env.JSEARCH_API_HOST = 'custom.jsearch.host';

      new JSearchProvider();

      expect(axios.create).toHaveBeenCalledWith(
        expect.objectContaining({
          baseURL: 'https://custom.jsearch.host',
          headers: expect.objectContaining({
            'X-RapidAPI-Key': 'my-custom-key',
            'X-RapidAPI-Host': 'custom.jsearch.host',
          }),
        }),
      );
    });

    it('should default API host when JSEARCH_API_HOST is not set', () => {
      delete process.env.JSEARCH_API_HOST;
      process.env.JSEARCH_API_KEY = 'test-key';

      new JSearchProvider();

      expect(axios.create).toHaveBeenCalledWith(
        expect.objectContaining({
          baseURL: 'https://jsearch.p.rapidapi.com',
        }),
      );
    });

    it('should expose the "jsearch" source id', () => {
      expect(provider.source).toBe('jsearch');
    });
  });

  // ─── Successful Search ────────────────────────────────────────

  describe('search', () => {
    it('should return normalized JobListing[] on successful API response', async () => {
      mockGet.mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      const results = await provider.search(baseSearchQuery);

      expect(results).toHaveLength(3);

      // First job: fully populated
      expect(results[0]).toEqual({
        id: 'abc123',
        title: 'Senior Frontend Developer',
        company: 'TechCorp Inc.',
        description: expect.stringContaining(
          'We are looking for an experienced frontend developer',
        ),
        url: 'https://example.com/jobs/abc123',
        location: 'San Francisco, CA, US',
        isRemote: false,
        employmentType: 'FULLTIME',
        salaryMin: 120000,
        salaryMax: 180000,
        salaryCurrency: 'USD',
        postedDate: new Date('2026-06-01T12:00:00.000Z'),
        country: 'US',
        source: 'jsearch',
      });

      // Second job: remote with no salary
      expect(results[1]).toEqual({
        id: 'def456',
        title: 'Remote Backend Engineer',
        company: 'CloudSoft',
        description:
          'Build scalable backend services with Node.js and PostgreSQL.',
        url: 'https://example.com/jobs/def456',
        location: 'Remote',
        isRemote: true,
        employmentType: 'CONTRACTOR',
        salaryMin: undefined,
        salaryMax: undefined,
        salaryCurrency: undefined,
        postedDate: new Date('2026-06-03T08:30:00.000Z'),
        source: 'jsearch',
      });

      // Third job: all empty fields get defaults
      expect(results[2]).toMatchObject({
        title: 'Untitled Position',
        company: 'Unknown Company',
        description: 'No description available.',
        url: '',
        location: 'Location not specified',
        source: 'jsearch',
      });
    });

    it('should generate a fallback ID when job_id is empty', async () => {
      mockGet.mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      const results = await provider.search(baseSearchQuery);

      expect(results[2].id).toMatch(/^jsearch-\d+-[a-z0-9]+$/);
    });

    it('should pass query and filter params to the API', async () => {
      mockGet.mockResolvedValueOnce({
        data: { ...mockJSearchSuccessResponse, data: [] },
      });

      await provider.search({
        query: 'backend developer',
        filters: {
          location: 'New York',
          remote: true,
          datePosted: 'month',
          employmentType: ['FULLTIME', 'CONTRACTOR'],
        },
      });

      expect(mockGet).toHaveBeenCalledWith('/search-v2', {
        params: expect.objectContaining({
          query: 'backend developer',
          location: 'New York',
          work_from_home: true,
          date_posted: 'month',
          employment_types: 'FULLTIME,CONTRACTOR',
        }),
      });
    });

    it('passes filters.country as the lowercase country param', async () => {
      mockGet.mockResolvedValueOnce({
        data: { ...mockJSearchSuccessResponse, data: [] },
      });

      await provider.search({ query: 'developer', filters: { country: 'AR' } });

      expect(mockGet).toHaveBeenCalledWith('/search-v2', {
        params: expect.objectContaining({ query: 'developer', country: 'ar' }),
      });
    });

    it('sets country only on on-site jobs with a valid ISO code', async () => {
      mockGet.mockResolvedValueOnce({ data: mockJSearchSuccessResponse });
      const [onSite, remote, empty] = await provider.search(baseSearchQuery);
      mockGet.mockResolvedValueOnce(singleJobResponse({ job_country: 'XX' }));
      const [invalid] = await provider.search(baseSearchQuery);
      // Only job_country counts: a state code is never read as a country.
      mockGet.mockResolvedValueOnce(
        singleJobResponse({
          job_city: 'Little Rock',
          job_state: 'AR',
          job_country: null,
        }),
      );
      const [stateOnly] = await provider.search(baseSearchQuery);

      expect(onSite.country).toBe('US');
      expect(remote.country).toBeUndefined();
      expect(empty.country).toBeUndefined();
      expect(invalid.country).toBeUndefined();
      expect(stateOnly.location).toBe('Little Rock, AR');
      expect(stateOnly.country).toBeUndefined();
    });

    it('should not pass date_posted when filter is "any"', async () => {
      mockGet.mockResolvedValueOnce({
        data: { ...mockJSearchSuccessResponse, data: [] },
      });

      await provider.search({
        query: 'test',
        filters: { datePosted: 'any' },
      });

      expect(mockGet).toHaveBeenCalledWith('/search-v2', {
        params: expect.not.objectContaining({
          date_posted: expect.anything(),
        }),
      });
    });

    it('should skip null entries inside the data array', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          status: 'OK',
          data: [null, mockJSearchSuccessResponse.data[0]],
        },
      });

      const results = await provider.search(baseSearchQuery);

      expect(results.map((job) => job.id)).toEqual(['abc123']);
    });

    it('reads jobs from the search-v2 { jobs, cursor } envelope', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          status: 'OK',
          data: {
            jobs: [mockJSearchSuccessResponse.data[0]],
            cursor: 'next-page-cursor',
          },
        },
      });

      const results = await provider.search(baseSearchQuery);

      expect(results.map((job) => job.id)).toEqual(['abc123']);
    });

    it('sends work_from_home only for remote searches and never page', async () => {
      mockGet.mockResolvedValue({ data: { status: 'OK', data: { jobs: [] } } });

      await provider.search({ query: 'remote dev', filters: { remote: true } });
      await provider.search({
        query: 'onsite dev',
        filters: { remote: false },
      });

      const calls = mockGet.mock.calls as Array<
        [string, { params: Record<string, unknown> }]
      >;
      const [remoteParams, onsiteParams] = calls.map(([, config]) => {
        return config.params;
      });
      expect(remoteParams).toMatchObject({ work_from_home: true });
      expect(remoteParams).not.toHaveProperty('remote_jobs_only');
      expect(remoteParams).not.toHaveProperty('page');
      expect(onsiteParams).not.toHaveProperty('work_from_home');
    });

    it.each<[Record<string, unknown>, string]>([
      [{ job_employment_type: 'Full-time and Contractor' }, 'FULLTIME'],
      [{ job_employment_type: 'Contractor' }, 'CONTRACTOR'],
      [{ job_employment_type: 'Part-time' }, 'PARTTIME'],
      [{ job_employment_type: 'Internship' }, 'INTERN'],
      [{ job_employment_type: 'FULLTIME' }, 'FULLTIME'],
      [
        {
          job_employment_types: ['CONTRACTOR'],
          job_employment_type: 'Full-time',
        },
        'CONTRACTOR',
      ],
      [{ job_employment_type: 'Temporary' }, 'Temporary'],
    ])('normalizes employment type %p to %s', async (overrides, expected) => {
      mockGet.mockResolvedValueOnce(singleJobResponse(overrides));

      const [job] = await provider.search(baseSearchQuery);

      expect(job.employmentType).toBe(expected);
    });
  });

  // ─── Request Spacing ──────────────────────────────────────────

  describe('request spacing', () => {
    const emptyResponse = { data: { status: 'OK', data: { jobs: [] } } };

    beforeEach(() => {
      jest.useFakeTimers();
    });

    it('starts concurrent requests at least JSEARCH_MIN_INTERVAL_MS apart', async () => {
      process.env.JSEARCH_MIN_INTERVAL_MS = '1000';
      const spaced = new JSearchProvider();
      mockGet.mockResolvedValue(emptyResponse);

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

    it('uses the default spacing when the setting is not a number', async () => {
      process.env.JSEARCH_MIN_INTERVAL_MS = 'fast';
      const spaced = new JSearchProvider();
      mockGet.mockResolvedValue(emptyResponse);

      const first = spaced.search({ query: 'one' });
      const second = spaced.search({ query: 'two' });

      await jest.advanceTimersByTimeAsync(1099);
      expect(mockGet).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(1);
      expect(mockGet).toHaveBeenCalledTimes(2);

      await Promise.all([first, second]);
    });

    it('gives the turns of aborted calls to the next caller', async () => {
      process.env.JSEARCH_MIN_INTERVAL_MS = '1000';
      const spaced = new JSearchProvider();
      mockGet.mockResolvedValue(emptyResponse);
      await spaced.search({ query: 'one' });

      const controllers = [1, 2, 3].map(() => new AbortController());
      const aborted = controllers.map((controller) =>
        spaced
          .search({ query: 'aborted' }, { signal: controller.signal })
          .catch((e: unknown) => e),
      );
      controllers.forEach((controller) => controller.abort());
      await Promise.all(aborted);
      const next = spaced.search({ query: 'two' });

      await jest.advanceTimersByTimeAsync(1000);
      await next;
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('refuses a call that could not start before its deadline', async () => {
      process.env.JSEARCH_MIN_INTERVAL_MS = '1000';
      const spaced = new JSearchProvider();
      mockGet.mockResolvedValue(emptyResponse);
      await spaced.search({ query: 'one' });

      const outcome = await spaced
        .search({ query: 'two' }, { deadline: Date.now() + 500 })
        .catch((e: unknown) => e);

      expect(outcome).toBeInstanceOf(JobProviderError);
      expect((outcome as JobProviderError).kind).toBe('timeout');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('stops waiting for a slot once the call is aborted', async () => {
      process.env.JSEARCH_MIN_INTERVAL_MS = '1000';
      const spaced = new JSearchProvider();
      mockGet.mockResolvedValue(emptyResponse);
      await spaced.search({ query: 'one' });

      const controller = new AbortController();
      const pending = spaced.search(
        { query: 'two' },
        { signal: controller.signal },
      );
      controller.abort();
      const outcome = await settleWithTimers(pending);

      expect(outcome).toBeInstanceOf(JobProviderError);
      expect((outcome as JobProviderError).kind).toBe('timeout');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });
  });

  // ─── Salary Annualization ─────────────────────────────────────

  describe('salary annualization', () => {
    it.each([
      ['HOUR', 50, 60, 104_000, 124_800],
      ['DAY', 400, 500, 104_000, 130_000],
      ['WEEK', 2_000, 2_500, 104_000, 130_000],
      ['MONTH', 9_000, 10_000, 108_000, 120_000],
      ['YEAR', 120_000, 150_000, 120_000, 150_000],
    ])(
      'annualizes %s amounts',
      async (
        period: string,
        min: number,
        max: number,
        expectedMin: number,
        expectedMax: number,
      ) => {
        mockGet.mockResolvedValueOnce(
          singleJobResponse({
            job_salary_period: period,
            job_min_salary: min,
            job_max_salary: max,
          }),
        );

        const [job] = await provider.search(baseSearchQuery);

        expect(job.salaryMin).toBe(expectedMin);
        expect(job.salaryMax).toBe(expectedMax);
      },
    );

    it('accepts a lowercase period', async () => {
      mockGet.mockResolvedValueOnce(
        singleJobResponse({
          job_salary_period: 'hour',
          job_min_salary: 25.5,
          job_max_salary: null,
        }),
      );

      const [job] = await provider.search(baseSearchQuery);

      expect(job.salaryMin).toBe(53_040);
      expect(job.salaryMax).toBeUndefined();
    });

    it.each([
      ['missing', undefined],
      ['null', null],
      ['unrecognized', 'FORTNIGHT'],
    ])(
      'leaves amounts as reported when the period is %s',
      async (_label: string, period: string | null | undefined) => {
        mockGet.mockResolvedValueOnce(
          singleJobResponse({
            job_salary_period: period,
            job_min_salary: 55.5,
            job_max_salary: 70,
          }),
        );

        const [job] = await provider.search(baseSearchQuery);

        expect(job.salaryMin).toBe(55.5);
        expect(job.salaryMax).toBe(70);
      },
    );
  });

  // ─── Error Handling (throw contract) ──────────────────────────

  describe('error handling', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    it('should throw not_configured without calling the API when the key is missing', async () => {
      delete process.env.JSEARCH_API_KEY;
      const noKeyProvider = new JSearchProvider();

      await expect(noKeyProvider.search(baseSearchQuery)).rejects.toMatchObject(
        {
          name: 'JobProviderError',
          provider: 'jsearch',
          kind: 'not_configured',
        },
      );
      expect(mockGet).not.toHaveBeenCalled();
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('JSEARCH_API_KEY'),
      );
    });

    it('should throw an http JobProviderError on a network error (not axios)', async () => {
      const networkError = new Error('Connection refused');
      mockGet.mockRejectedValue(networkError);

      const error = await settleWithTimers(provider.search(baseSearchQuery));

      expect(error).toBeInstanceOf(JobProviderError);
      expect(error).toMatchObject({
        provider: 'jsearch',
        kind: 'http',
        status: undefined,
        cause: networkError,
      });
      expect((error as Error).message).toContain('Connection refused');
      expect(mockGet).toHaveBeenCalledTimes(3);
      // Last warning should contain the error message (after 2 retry warnings)
      expect(mockWarn).toHaveBeenLastCalledWith(
        expect.stringContaining('Connection refused'),
      );
    });

    it('should throw an http JobProviderError with the status on a 500', async () => {
      mockGet.mockRejectedValue(
        axiosError('Internal Server Error', { status: 500 }),
      );

      const error = await settleWithTimers(provider.search(baseSearchQuery));

      expect(error).toMatchObject({ kind: 'http', status: 500 });
      expect(mockGet).toHaveBeenCalledTimes(3);
      expect(mockWarn).toHaveBeenLastCalledWith(
        expect.stringContaining('HTTP 500'),
      );
    });

    it('should classify HTTP 429 as rate_limited without retrying', async () => {
      mockGet.mockRejectedValue(
        axiosError('Too Many Requests', { status: 429 }),
      );

      const error = await settleWithTimers(provider.search(baseSearchQuery));

      expect(error).toMatchObject({
        name: 'JobProviderError',
        kind: 'rate_limited',
        status: 429,
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenLastCalledWith(
        expect.stringContaining('rate limit'),
      );
    });

    it('should classify an axios timeout as timeout', async () => {
      mockGet.mockRejectedValue(
        axiosError('timeout of 10000ms exceeded', { code: 'ECONNABORTED' }),
      );

      const error = await settleWithTimers(provider.search(baseSearchQuery));

      expect(error).toMatchObject({ kind: 'timeout', status: undefined });
      expect(mockGet).toHaveBeenCalledTimes(3);
    });

    it('should not retry a non-transient 4xx', async () => {
      mockGet.mockRejectedValue(axiosError('Forbidden', { status: 403 }));

      const error = await settleWithTimers(provider.search(baseSearchQuery));

      expect(error).toMatchObject({ kind: 'http', status: 403 });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('should throw invalid_response on an empty/invalid API response', async () => {
      mockGet.mockResolvedValueOnce({ data: { status: 'ERROR', data: null } });

      await expect(provider.search(baseSearchQuery)).rejects.toMatchObject({
        kind: 'invalid_response',
      });
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('unexpected response structure'),
      );
    });

    it('should throw invalid_response when response data is not an array', async () => {
      mockGet.mockResolvedValueOnce({
        data: { status: 'OK', data: 'not-an-array' },
      });

      await expect(provider.search(baseSearchQuery)).rejects.toBeInstanceOf(
        JobProviderError,
      );
    });
  });

  // ─── Retry Logic ──────────────────────────────────────────────

  describe('retry logic', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    it('should retry on failure and succeed on second attempt', async () => {
      mockGet
        .mockRejectedValueOnce(new Error('Temporary failure'))
        .mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      const results = await settleWithTimers(provider.search(baseSearchQuery));

      expect(mockGet).toHaveBeenCalledTimes(2);
      expect(results).toHaveLength(3);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('retrying'),
      );
    });

    it('should retry up to MAX_RETRIES (2) and then throw', async () => {
      mockGet
        .mockRejectedValueOnce(new Error('Failure 1'))
        .mockRejectedValueOnce(new Error('Failure 2'))
        .mockRejectedValueOnce(new Error('Failure 3'));

      const error = await settleWithTimers(provider.search(baseSearchQuery));

      expect(mockGet).toHaveBeenCalledTimes(3); // initial + 2 retries
      expect(error).toBeInstanceOf(JobProviderError);
      expect((error as Error).message).toContain('Failure 3');
      expect(mockWarn).toHaveBeenCalledTimes(3); // 2 retry warnings + 1 error
    });

    it.each<[string, Error, string]>([
      [
        'a request timeout',
        axiosError('timeout of 20000ms exceeded', { code: 'ECONNABORTED' }),
        'attempt 1/3: no response within 20000ms',
      ],
      [
        'a server error',
        axiosError('Bad Gateway', { status: 502 }),
        'attempt 1/3: HTTP 502',
      ],
      [
        'a network error',
        axiosError('socket hang up', { code: 'ECONNRESET' }),
        'attempt 1/3: ECONNRESET',
      ],
    ])('logs why the attempt failed on %s', async (_label, failure, reason) => {
      mockGet
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      await settleWithTimers(provider.search(baseSearchQuery));

      expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining(reason));
    });

    it('passes the abort signal to the HTTP client', async () => {
      const controller = new AbortController();
      mockGet.mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      await provider.search(baseSearchQuery, { signal: controller.signal });

      expect(mockGet).toHaveBeenCalledWith('/search-v2', {
        params: expect.any(Object),
        signal: controller.signal,
      });
    });

    it('stops retrying once the signal is aborted during the backoff', async () => {
      const controller = new AbortController();
      mockGet.mockRejectedValue(new Error('Connection reset'));

      const pending = provider
        .search(baseSearchQuery, { signal: controller.signal })
        .catch((error: unknown) => error);
      await jest.advanceTimersByTimeAsync(500);
      controller.abort();
      await jest.advanceTimersByTimeAsync(10_000);
      const error = await pending;

      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(error).toMatchObject({
        name: 'JobProviderError',
        kind: 'timeout',
      });
      expect(jest.getTimerCount()).toBe(0);
    });

    it('makes no retry when the request itself was aborted', async () => {
      const controller = new AbortController();
      mockGet.mockImplementation(() => {
        controller.abort();
        return Promise.reject(axiosError('canceled', { code: 'ERR_CANCELED' }));
      });

      const error = await settleWithTimers(
        provider.getJob('abc123', { signal: controller.signal }),
      );

      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(error).toMatchObject({ kind: 'timeout' });
    });

    it('should use exponential backoff for retries', async () => {
      mockGet
        .mockRejectedValueOnce(new Error('Fail 1'))
        .mockRejectedValueOnce(new Error('Fail 2'))
        .mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      const searchPromise = provider.search(baseSearchQuery);

      // First retry delay is 1000ms
      await jest.advanceTimersByTimeAsync(999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockGet).toHaveBeenCalledTimes(2);
      // Second retry delay is 2000ms
      await jest.advanceTimersByTimeAsync(1999);
      expect(mockGet).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(1);

      const results = await searchPromise;

      expect(mockGet).toHaveBeenCalledTimes(3);
      expect(results).toHaveLength(3);
    });
  });

  // ─── getJob ───────────────────────────────────────────────────

  describe('getJob', () => {
    it('should fetch /job-details by id and return the normalized listing', async () => {
      mockGet.mockResolvedValueOnce(
        singleJobResponse({ job_id: 'abc123', job_salary_period: 'MONTH' }),
      );

      const job = await provider.getJob('abc123');

      expect(mockGet).toHaveBeenCalledWith('/job-details', {
        params: { job_id: 'abc123' },
      });
      expect(job).toMatchObject({
        id: 'abc123',
        title: 'Senior Frontend Developer',
        source: 'jsearch',
        salaryMin: 1_440_000,
      });
    });

    it('should keep the requested id when the payload omits job_id', async () => {
      mockGet.mockResolvedValueOnce(singleJobResponse({ job_id: '' }));

      const job = await provider.getJob('requested-id');

      expect(job?.id).toBe('requested-id');
    });

    it('should return null when JSearch returns no job for the id', async () => {
      mockGet.mockResolvedValueOnce({ data: { status: 'OK', data: [] } });

      await expect(provider.getJob('missing')).resolves.toBeNull();
    });

    it('should return null on HTTP 404 without retrying', async () => {
      mockGet.mockRejectedValue(axiosError('Not Found', { status: 404 }));

      await expect(provider.getJob('missing')).resolves.toBeNull();
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('should throw on a server failure', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValue(axiosError('Bad Gateway', { status: 502 }));

      const error = await settleWithTimers(provider.getJob('abc123'));

      expect(error).toMatchObject({ kind: 'http', status: 502 });
    });

    it('should throw not_configured when the key is missing', async () => {
      delete process.env.JSEARCH_API_KEY;
      const noKeyProvider = new JSearchProvider();

      await expect(noKeyProvider.getJob('abc123')).rejects.toMatchObject({
        kind: 'not_configured',
      });
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  // ─── Field Normalization ──────────────────────────────────────

  describe('field normalization', () => {
    it.each([
      ['javascript:alert(1)', ''],
      ['data:text/html,<script>alert(1)</script>', ''],
      ['ftp://files.example.com/job.pdf', ''],
      ['/relative/apply', ''],
      ['  https://example.com/apply?id=1  ', 'https://example.com/apply?id=1'],
      ['http://example.com/apply', 'http://example.com/apply'],
    ])('keeps only http(s) apply links: %p -> %p', async (link, expected) => {
      mockGet.mockResolvedValueOnce(
        singleJobResponse({ job_apply_link: link }),
      );

      const results = await provider.search(baseSearchQuery);

      expect(results[0].url).toBe(expected);
    });

    it('should trim whitespace from title and company', async () => {
      mockGet.mockResolvedValueOnce(
        singleJobResponse({
          job_title: '  Full Stack Developer  ',
          employer_name: '  BigCo  ',
        }),
      );

      const results = await provider.search(baseSearchQuery);

      expect(results[0].title).toBe('Full Stack Developer');
      expect(results[0].company).toBe('BigCo');
    });

    it('should build location with city and state for non-remote jobs', async () => {
      mockGet.mockResolvedValueOnce(
        singleJobResponse({
          job_is_remote: false,
          job_city: 'Austin',
          job_state: 'TX',
          job_country: 'US',
        }),
      );

      const results = await provider.search(baseSearchQuery);

      expect(results[0].location).toBe('Austin, TX, US');
      expect(results[0].isRemote).toBe(false);
    });

    it('should build location as "Remote" for remote jobs even with city', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          status: 'OK',
          data: [
            {
              ...mockJSearchSuccessResponse.data[1],
              job_is_remote: true,
              job_city: 'Chicago',
              job_state: 'IL',
            },
          ],
        },
      });

      const results = await provider.search(baseSearchQuery);

      expect(results[0].location).toBe('Remote, Chicago, IL');
      expect(results[0].isRemote).toBe(true);
    });

    it('should leave isRemote and employmentType undefined when not reported', async () => {
      mockGet.mockResolvedValueOnce(
        singleJobResponse({
          job_is_remote: undefined,
          job_employment_type: undefined,
        }),
      );

      const [job] = await provider.search(baseSearchQuery);

      expect(job.isRemote).toBeUndefined();
      expect(job.employmentType).toBeUndefined();
    });

    it('should keep the full description well beyond 500 chars', async () => {
      const longDescription = 'A'.repeat(5000);
      mockGet.mockResolvedValueOnce(
        singleJobResponse({ job_description: longDescription }),
      );

      const results = await provider.search(baseSearchQuery);

      expect(results[0].description).toBe(longDescription);
    });

    it('should cap very long descriptions at 12000 chars including the ellipsis', async () => {
      const hugeDescription = 'B'.repeat(20000);
      mockGet.mockResolvedValueOnce(
        singleJobResponse({ job_description: hugeDescription }),
      );

      const results = await provider.search(baseSearchQuery);

      expect(results[0].description).toHaveLength(
        JSEARCH_MAX_DESCRIPTION_LENGTH,
      );
      expect(results[0].description).toMatch(/…$/);
    });

    it('should handle null posted date by using current date', async () => {
      const before = new Date();
      mockGet.mockResolvedValueOnce(
        singleJobResponse({ job_posted_at_datetime_utc: null }),
      );

      const results = await provider.search(baseSearchQuery);
      const after = new Date();

      expect(results[0].postedDate.getTime()).toBeGreaterThanOrEqual(
        before.getTime() - 1000,
      );
      expect(results[0].postedDate.getTime()).toBeLessThanOrEqual(
        after.getTime() + 1000,
      );
    });

    it('should set source to "jsearch" for all results', async () => {
      mockGet.mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      const results = await provider.search(baseSearchQuery);

      results.forEach((result) => {
        expect(result.source).toBe('jsearch');
      });
    });
  });

  // ─── Edge Cases ───────────────────────────────────────────────

  describe('edge cases', () => {
    it('should return an empty array when nothing matched', async () => {
      mockGet.mockResolvedValueOnce({
        data: { status: 'OK', data: [] },
      });

      const results = await provider.search(baseSearchQuery);

      expect(results).toEqual([]);
    });

    it('should handle query without filters', async () => {
      mockGet.mockResolvedValueOnce({
        data: { status: 'OK', data: [] },
      });

      await provider.search({ query: 'developer' });

      expect(mockGet).toHaveBeenCalledWith('/search-v2', {
        params: expect.objectContaining({
          query: 'developer',
        }),
      });
    });
  });
});
