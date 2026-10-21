import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import { inspect } from 'util';
import {
  DEFAULT_JOBVEN_QUERY_TTL_MS,
  JOBVEN_CURSOR_TTL_MS,
  JOBVEN_PAGING,
  JobvenProvider,
  jobvenQuery,
  jobvenVerdict,
} from './jobven.provider';
import { JobProviderError } from '../errors/job-errors';
import { MAX_LISTING_DESCRIPTION_LENGTH } from '../postings/listing-normalizers';
import { DEFAULT_QUOTA_RECHECK_MS } from './provider-allowance';

// Mock axios: Jobven is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const mockWarn = jest.fn();
const mockLog = jest.fn();
const mockDebug = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: mockLog,
    error: jest.fn(),
    debug: mockDebug,
    verbose: jest.fn(),
  })),
}));

const KEY = 'test-jobven-key-0123456789';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-10-15T12:00:00Z');

type JobvenPage = {
  data: Array<Record<string, unknown>>;
  meta: Record<string, unknown>;
};

function fixture(name: string): JobvenPage {
  return JSON.parse(
    readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8'),
  ) as JobvenPage;
}

/**
 * Real `GET /v1/public/jobs` answers (2026-10-15), a few jobs each, their
 * descriptions cut short (em dashes replaced by hyphens): "software
 * engineer" in Argentina, remote anywhere, and without filters.
 */
const SEARCH_AR = fixture('jobven-search-ar');
const SEARCH_REMOTE = fixture('jobven-search-remote');
const SEARCH_SWE = fixture('jobven-search-swe');

/** The empty answer of a search that matched nothing. */
const EMPTY = {
  data: [],
  meta: { count: 0, hasMore: false, requestTimeMs: 22 },
};

/** One job based on a real one, with overrides. */
function job(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...SEARCH_AR.data[0], ...overrides };
}

function response(jobs: unknown[], meta: Record<string, unknown> = {}) {
  return { data: { data: jobs, meta: { hasMore: false, ...meta } } };
}

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(
  message: string,
  options: {
    status?: number;
    data?: unknown;
    headers?: Record<string, string>;
  } = {},
): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    // An AxiosError carries the request, its key header included.
    config: { headers: { 'X-API-Key': KEY } },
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

describe('jobvenQuery', () => {
  it('lowercases, drops double quotes and leading minus signs', () => {
    expect(jobvenQuery('  "Software Engineer"  ')).toBe('software engineer');
    expect(jobvenQuery('React OR Vue -senior')).toBe('react or vue senior');
    expect(jobvenQuery('--remote - "  " C++')).toBe('remote c++');
  });

  it('is empty when no word is left', () => {
    expect(jobvenQuery(' " - -- " ')).toBe('');
  });
});

describe('jobvenVerdict', () => {
  it('reads the monthly limit as a used-up allowance until resetAt', () => {
    expect(
      jobvenVerdict({
        status: 429,
        data: {
          statusCode: 429,
          message: 'Monthly job limit exceeded',
          error: 'Quota Exceeded',
          resetAt: 1792633350,
        },
        headers: {},
      }),
    ).toEqual({
      kind: 'quota_exhausted',
      reason: 'monthly job allowance used up: Monthly job limit exceeded',
      until: 1792633350 * 1000,
    });
    expect(
      jobvenVerdict({
        status: 429,
        data: { error: 'Quota Exceeded' },
        headers: {},
      }),
    ).toEqual({
      kind: 'quota_exhausted',
      reason: 'monthly job allowance used up',
    });
  });

  it('reads any other 429 as a throttle for its retryAfter', () => {
    expect(
      jobvenVerdict({
        status: 429,
        data: {
          message: 'Rate limit exceeded',
          error: 'Too Many Requests',
          retryAfter: 2,
        },
        headers: {},
      }),
    ).toEqual({ kind: 'throttled', waitMs: 2000 });
    expect(
      jobvenVerdict({
        status: 429,
        data: 'Rate limit exceeded. Please retry after 1 second.',
        headers: { 'retry-after': '1' },
      }),
    ).toEqual({ kind: 'throttled' });
  });

  it('leaves every other status to the HTTP client', () => {
    expect(
      jobvenVerdict({ status: 500, data: {}, headers: {} }),
    ).toBeUndefined();
  });
});

describe('JobvenProvider', () => {
  let provider: JobvenProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.JOBVEN_API_KEY = KEY;
    delete process.env.JOBVEN_QUERY_TTL_MS;
    delete process.env.JOBS_MAX_POSTING_AGE_DAYS;
    delete process.env.JOBS_PROVIDER_QUOTA_RECHECK_MS;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.JOBVEN_MIN_INTERVAL_MS = '0';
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

    provider = new JobvenProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  const searchAr = (page = 1) =>
    provider.searchPage(
      { query: 'software engineer', filters: { country: 'AR' } },
      { page },
    );

  /** The query parameters of the `index`th GET. */
  const sentParams = (index = 0) =>
    (mockGet.mock.calls[index][1] as { params: Record<string, string> }).params;

  /** `postedAfter` for a search sent at `now` with a `days` window. */
  const postedAfter = (now: number, days = 30) =>
    String(Math.floor((now - days * DAY) / 1000));

  describe('configuration', () => {
    it('is metered: off the public board, no attribution', () => {
      expect(provider.source).toBe('jobven');
      expect(provider.metered).toBe(true);
      expect(provider.publicBoard).toBe(false);
      expect(provider).not.toHaveProperty('attributionName');
    });

    it('forbids syndication: its terms forbid redistributing the data', () => {
      expect(provider.syndicationAllowed).toBe(false);
    });

    it('supports the country and remote search filters', () => {
      expect(provider.supportedSearchFilters).toEqual(['country', 'remote']);
    });

    it('pages 25 jobs at a time, at most 3 pages', () => {
      expect(provider.paging).toBe(JOBVEN_PAGING);
      expect(JOBVEN_PAGING).toEqual({ pageSize: 25, maxPages: 3 });
    });

    it('calls api.jobven.com with a descriptive User-Agent and a 15 s timeout', () => {
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://api.jobven.com',
        timeout: 15000,
        headers: {
          'User-Agent': expect.stringContaining('Curri'),
          Accept: 'application/json',
        },
      });
    });

    it('keeps query-log entries 24 hours unless JOBVEN_QUERY_TTL_MS says otherwise', () => {
      expect(provider.queryLogTtlMs).toBe(DEFAULT_JOBVEN_QUERY_TTL_MS);
      expect(DEFAULT_JOBVEN_QUERY_TTL_MS).toBe(24 * HOUR);

      process.env.JOBVEN_QUERY_TTL_MS = '3600000';
      expect(new JobvenProvider().queryLogTtlMs).toBe(HOUR);
    });

    it('has no single-job lookup', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
    });

    it('fails as not_configured, sending nothing, without JOBVEN_API_KEY', async () => {
      delete process.env.JOBVEN_API_KEY;
      const unconfigured = new JobvenProvider();

      const error = await unconfigured
        .search({ query: 'software engineer' })
        .catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('not_configured');
      expect(mockGet).not.toHaveBeenCalled();
      expect(mockWarn).toHaveBeenCalledWith(
        'JOBVEN_API_KEY is not set: Jobven calls are disabled',
      );
    });
  });

  describe('search request', () => {
    it('GETs the cleaned query, a 30-day window, plain text and 100 jobs, with the key as X-API-Key', async () => {
      mockGet.mockResolvedValueOnce({ data: EMPTY });

      await provider.search({ query: ' Software "Engineer" ' });

      expect(mockGet).toHaveBeenCalledWith('/v1/public/jobs', {
        params: {
          q: 'software engineer',
          postedAfter: postedAfter(NOW),
          descriptionFormat: 'plain',
          limit: '100',
        },
        signal: undefined,
        headers: { 'X-API-Key': KEY },
      });
      expect(postedAfter(NOW)).toBe(String(NOW / 1000 - 30 * 24 * 3600));
    });

    it('narrows to the Location country and to remote work', async () => {
      mockGet.mockResolvedValue({ data: EMPTY });

      await provider.search({
        query: 'software engineer',
        filters: { country: 'AR', remote: true },
      });
      await provider.search({
        query: 'software engineer',
        filters: { country: 'not a code', remote: false },
      });

      expect(sentParams(0)).toMatchObject({
        country: 'AR',
        'remoteType[]': 'remote',
      });
      expect(sentParams(1)).not.toHaveProperty('country');
      expect(sentParams(1)).not.toHaveProperty('remoteType[]');
    });

    it('reads the window from JOBS_MAX_POSTING_AGE_DAYS', async () => {
      process.env.JOBS_MAX_POSTING_AGE_DAYS = '7';
      mockGet.mockResolvedValueOnce({ data: EMPTY });

      await new JobvenProvider().search({ query: 'software engineer' });

      expect(sentParams()).toMatchObject({ postedAfter: postedAfter(NOW, 7) });
    });

    it('does not search a query with no word left, sending nothing', async () => {
      expect(provider.canSearch({ query: ' "-" ' })).toBe(false);
      expect(provider.canSearch({ query: 'software engineer' })).toBe(true);

      await expect(
        provider.searchPage({ query: ' "-" ' }, { page: 1 }),
      ).resolves.toEqual({ listings: [], hasMore: false });
      expect(mockGet).not.toHaveBeenCalled();
    });

    it('logs an empty answer with its query and country', async () => {
      mockGet.mockResolvedValueOnce({ data: EMPTY });

      await expect(
        provider.searchPage(
          { query: 'zzqxwvplokj', filters: { country: 'AR' } },
          { page: 1 },
        ),
      ).resolves.toEqual({ listings: [], hasMore: false });
      expect(mockLog).toHaveBeenCalledWith(
        'Jobven: no results for "zzqxwvplokj" in AR (page 1)',
      );
    });

    it('never logs the key or the request headers', async () => {
      mockGet.mockResolvedValueOnce({ data: SEARCH_AR });
      await searchAr();
      mockGet.mockRejectedValueOnce(
        axiosError('Request failed with status code 500', { status: 500 }),
      );
      mockGet.mockRejectedValueOnce(
        axiosError('Request failed with status code 500', { status: 500 }),
      );
      const error = await settleWithTimers(
        provider.search({ query: 'designer' }),
      );

      expect(error).toMatchObject({ kind: 'http', status: 500 });
      expect(allLogs()).not.toContain(KEY);
      expect(allLogs()).not.toContain('X-API-Key');
      expect(inspect(error, { depth: 20, showHidden: true })).not.toContain(
        KEY,
      );
    });
  });

  describe('mapping the saved real responses', () => {
    it('maps the Argentina jobs', async () => {
      mockGet.mockResolvedValueOnce({ data: SEARCH_AR });

      const { listings } = await searchAr();

      expect(listings).toHaveLength(4);
      expect(listings[0]).toMatchObject({
        id: 'cdba81bf-1639-4aa2-9ef7-9356a8a6ee64',
        title: 'Senior Software Engineer, Security Platform',
        company: 'sezzle.com',
        url: 'https://job-boards.greenhouse.io/sezzle/jobs/8031664003',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['AR'],
        location: 'Remote: Argentina',
        employmentType: 'FULLTIME',
        seniority: 'senior',
        salaryMin: 60000,
        salaryMax: 114000,
        salaryPeriod: 'month',
        salaryCurrency: 'USD',
        source: 'jobven',
      });
      expect(listings[0].postedDate.toISOString()).toBe(
        '2026-10-14T01:09:55.000Z',
      );
      expect(listings[0].description).toMatch(
        /^The salary range for this role is \$5,000 - \$9,500 per month/,
      );
      expect(listings[0]).not.toHaveProperty('descriptionComplete');
      expect(listings[0].country).toBeUndefined();
      expect(listings[0].expiresAt).toBeUndefined();

      expect(listings[1]).toMatchObject({
        company: 'avature.net',
        isRemote: false,
        country: 'AR',
        location: 'Hybrid: La Plata, Argentina +5',
      });
      expect(listings[1].remoteScope).toBeUndefined();
      expect(listings[1].salaryMin).toBeUndefined();

      expect(listings[2]).toMatchObject({
        company: 'MercadoLibre',
        isRemote: false,
        location: 'Hybrid: Bogotá, Colombia +1',
      });
      expect(listings[2].country).toBeUndefined();

      expect(listings[3]).toMatchObject({
        company: 'domino.ai',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['AR', 'CA', 'US'],
        location: 'Remote: Argentina, Canada, United States',
        seniority: 'lead',
        salaryMin: 200000,
        salaryMax: 235000,
        salaryPeriod: 'year',
        salaryCurrency: 'USD',
      });
    });

    it('never reads a remote job with only XX locations as worldwide', async () => {
      mockGet.mockResolvedValueOnce({ data: SEARCH_REMOTE });

      const { listings } = await provider.searchPage(
        { query: 'software engineer', filters: { remote: true } },
        { page: 1 },
      );

      expect(listings).toHaveLength(3);
      expect(listings[0]).toMatchObject({
        company: 'liftoff.ai',
        remoteScope: 'restricted',
        locationRestrictions: ['US'],
        location: 'Remote: United States',
      });
      expect(listings[1]).toMatchObject({
        company: 'beacon.bio',
        remoteScope: 'restricted',
        locationRestrictions: ['FR', 'US'],
      });
      expect(listings[2]).toMatchObject({
        company: 'Obvio',
        isRemote: true,
        remoteScope: 'unknown',
        locationRestrictions: [],
        location: 'Remote',
      });
    });

    it('reads on-site and flexible jobs in their one country', async () => {
      mockGet.mockResolvedValueOnce({ data: SEARCH_SWE });

      const { listings } = await provider.searchPage(
        { query: 'software engineer' },
        { page: 1 },
      );

      expect(listings[0]).toMatchObject({
        company: 'Amazon',
        isRemote: false,
        country: 'US',
        location: 'New York City, New York, United States +7',
        salaryMin: 143700,
        salaryMax: 223600,
        salaryPeriod: 'year',
      });
      expect(listings[1]).toMatchObject({
        location: 'Toronto, Ontario, Canada',
        country: 'CA',
        salaryCurrency: 'CAD',
      });
      expect(listings[2]).toMatchObject({
        company: 'Rolls-Royce Holdings',
        isRemote: false,
        country: 'GB',
        location: 'Derby, United Kingdom +1',
      });
      expect(listings[2].expiresAt?.toISOString()).toBe(
        '2026-10-29T23:59:59.000Z',
      );
    });
  });

  describe('field rules', () => {
    async function mapOne(overrides: Record<string, unknown>) {
      mockGet.mockResolvedValueOnce(response([job(overrides)]));
      return (await searchAr()).listings[0];
    }

    it.each([
      [
        { min: 30, max: 40, period: 'hour', currency: 'usd' },
        62400,
        83200,
        'hour',
      ],
      [{ min: 200, period: 'day', currency: 'EUR' }, 52000, undefined, 'day'],
      [{ min: 1000, max: 1200, period: 'week' }, 52000, 62400, 'week'],
      [{ min: 2000, period: 'bi-weekly' }, 52000, undefined, undefined],
      [{ min: 90000, max: 120000, period: 'year' }, 90000, 120000, 'year'],
    ])(
      'annualizes the salary %j',
      async (salary, salaryMin, salaryMax, salaryPeriod) => {
        const listing = await mapOne({ salary });
        expect(listing.salaryMin).toBe(salaryMin);
        expect(listing.salaryMax).toBe(salaryMax);
        expect(listing.salaryPeriod).toBe(salaryPeriod);
      },
    );

    it('keeps no salary without a known period or an amount', async () => {
      for (const salary of [
        { min: 5000, max: 9000, period: 'fortnightly', currency: 'USD' },
        { min: null, max: null, period: 'annual', currency: 'USD' },
        null,
      ]) {
        const listing = await mapOne({ salary });
        expect(listing.salaryMin).toBeUndefined();
        expect(listing.salaryMax).toBeUndefined();
        expect(listing.salaryCurrency).toBeUndefined();
      }
    });

    it.each([
      ['full_time', 'FULLTIME'],
      ['part_time', 'PARTTIME'],
      ['contract', 'CONTRACTOR'],
      ['temporary', 'CONTRACTOR'],
      ['internship', 'INTERN'],
      ['volunteer', undefined],
    ])('maps the employment type %s to %p', async (type, expected) => {
      expect((await mapOne({ employmentType: type })).employmentType).toBe(
        expected,
      );
    });

    it.each([
      ['entry', 'entry'],
      ['mid', 'mid'],
      ['executive', 'director'],
      ['unknown', undefined],
    ])('maps the experience level %s to %p', async (level, expected) => {
      expect((await mapOne({ experienceLevel: level })).seniority).toBe(
        expected,
      );
    });

    it('reads a flexible job as on-site', async () => {
      const listing = await mapOne({
        remoteType: 'flexible',
        locations: [{ addressCountry: 'AR', addressLocality: 'Buenos Aires' }],
      });

      expect(listing).toMatchObject({
        isRemote: false,
        country: 'AR',
        location: 'Buenos Aires, Argentina',
      });
    });

    it('leaves an on-site job without a known country unplaced', async () => {
      const listing = await mapOne({
        remoteType: 'onsite',
        locations: [{ addressCountry: 'XX' }],
      });

      expect(listing.location).toBe('');
      expect(listing.country).toBeUndefined();
    });

    it('leaves a job without a posting time undated', async () => {
      expect((await mapOne({ postedAt: null })).postedDate.getTime()).toBeNaN();
    });

    it('names the company "Unknown Company" without one', async () => {
      expect((await mapOne({ companies: [] })).company).toBe('Unknown Company');
    });

    it('skips jobs without an id, a title or a usable apply link', async () => {
      mockGet.mockResolvedValueOnce(
        response([
          job({ id: null }),
          job({ id: 'b', title: ' ' }),
          job({ id: 'c', applyUrl: 'javascript:alert(1)' }),
          job({ id: 'd' }),
          job({ id: 'd' }),
        ]),
      );

      const { listings } = await searchAr();

      expect(listings.map((listing) => listing.id)).toEqual(['d']);
    });

    it('caps long descriptions and fills empty ones', async () => {
      const long = await mapOne({ descriptionPlain: 'a'.repeat(20000) });
      expect(long.description).toHaveLength(MAX_LISTING_DESCRIPTION_LENGTH);

      const empty = await mapOne({ descriptionPlain: null });
      expect(empty.description).toBe('No description available.');
    });
  });

  describe('paging', () => {
    it('sends the cursor and window of page 1 with page 2', async () => {
      mockGet
        .mockResolvedValueOnce({ data: SEARCH_AR })
        .mockResolvedValueOnce(response([job({ id: 'next' })]));

      const first = await searchAr(1);
      jest.setSystemTime(NOW + 60_000);
      const second = await searchAr(2);

      expect(first.hasMore).toBe(true);
      expect(first.newestPostedAt?.toISOString()).toBe(
        '2026-10-14T01:09:55.000Z',
      );
      expect(sentParams(1)).toEqual({
        ...sentParams(0),
        cursor: SEARCH_AR.meta.nextCursor,
        postedAfter: postedAfter(NOW),
      });
      expect(second).toMatchObject({ hasMore: false });
      expect(second.listings.map((listing) => listing.id)).toEqual(['next']);
    });

    it('answers an empty page, sending nothing, without a known cursor', async () => {
      mockGet.mockResolvedValueOnce({ data: SEARCH_AR });
      await searchAr(1);

      // Another query, another country, a third page never reached.
      for (const [query, country, page] of [
        ['designer', 'AR', 2],
        ['software engineer', 'BR', 2],
        ['software engineer', 'AR', 3],
      ] as const) {
        await expect(
          provider.searchPage({ query, filters: { country } }, { page }),
        ).resolves.toEqual({ listings: [], hasMore: false });
      }
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(mockDebug).toHaveBeenCalledWith(
        'Jobven: no cursor for page 2 of "designer": not searched',
      );
    });

    it(`forgets a cursor after ${JOBVEN_CURSOR_TTL_MS / 60_000} minutes`, async () => {
      mockGet.mockResolvedValueOnce({ data: SEARCH_AR });
      await searchAr(1);

      jest.setSystemTime(NOW + JOBVEN_CURSOR_TTL_MS);

      await expect(searchAr(2)).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('has no more without hasMore or a cursor, and never goes past page 3', async () => {
      mockGet.mockResolvedValueOnce(
        response([job()], { hasMore: true, nextCursor: '' }),
      );

      await expect(searchAr(1)).resolves.toMatchObject({ hasMore: false });
      await expect(searchAr(4)).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });
  });

  describe('allowance and throttles', () => {
    it('pauses until resetAt on the monthly limit, sending nothing meanwhile', async () => {
      const resetAt = Math.floor((NOW + 7 * DAY) / 1000);
      mockGet.mockRejectedValue(
        axiosError('Request failed with status code 429', {
          status: 429,
          data: {
            statusCode: 429,
            message: 'Monthly job limit exceeded',
            error: 'Quota Exceeded',
            resetAt,
          },
          headers: { 'retry-after': '60' },
        }),
      );

      const error = await searchAr().catch((e: unknown) => e);
      const next = await searchAr().catch((e: unknown) => e);

      expect(error).toBeInstanceOf(JobProviderError);
      expect((error as JobProviderError).kind).toBe('quota_exhausted');
      expect(next).toMatchObject({ kind: 'quota_exhausted', notSent: true });
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledWith(
        `Jobven: monthly job allowance used up: Monthly job limit exceeded; searches paused until ${new Date(resetAt * 1000).toISOString()}`,
      );
      expect(provider.canSearch({ query: 'software engineer' })).toBe(false);
      jest.setSystemTime(resetAt * 1000);
      expect(provider.canSearch({ query: 'software engineer' })).toBe(true);
    });

    it('pauses for the recheck wait on the monthly limit without resetAt', async () => {
      mockGet.mockRejectedValueOnce(
        axiosError('Request failed with status code 429', {
          status: 429,
          data: { message: 'Monthly job limit exceeded' },
        }),
      );

      await searchAr().catch((e: unknown) => e);

      expect(provider.canSearch()).toBe(false);
      jest.setSystemTime(NOW + DEFAULT_QUOTA_RECHECK_MS);
      expect(provider.canSearch()).toBe(true);
    });

    it('waits out a plain 429 for its retryAfter and retries', async () => {
      mockGet
        .mockRejectedValueOnce(
          axiosError('Request failed with status code 429', {
            status: 429,
            data: {
              statusCode: 429,
              message: 'Rate limit exceeded',
              error: 'Too Many Requests',
              retryAfter: 1,
            },
          }),
        )
        .mockResolvedValueOnce({ data: SEARCH_AR });

      const result = await settleWithTimers(searchAr());

      expect(result).toMatchObject({ hasMore: true });
      expect(mockGet).toHaveBeenCalledTimes(2);
      expect(mockWarn).toHaveBeenCalledWith(
        'Jobven /v1/public/jobs throttled (HTTP 429); waiting 1000ms and retrying',
      );
      expect(provider.canSearch()).toBe(true);
    });

    it('waits for the Retry-After header when the body gives no wait', async () => {
      mockGet
        .mockRejectedValueOnce(
          axiosError('Request failed with status code 429', {
            status: 429,
            data: {
              message: 'Rate limit exceeded. Please retry after 1 second.',
            },
            headers: { 'retry-after': '2' },
          }),
        )
        .mockResolvedValueOnce({ data: EMPTY });

      await settleWithTimers(searchAr());

      expect(mockWarn).toHaveBeenCalledWith(
        'Jobven /v1/public/jobs throttled (HTTP 429); waiting 2000ms and retrying',
      );
    });
  });

  describe('request spacing', () => {
    it('starts requests a second apart by default', async () => {
      delete process.env.JOBVEN_MIN_INTERVAL_MS;
      const spaced = new JobvenProvider();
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

    it('honours JOBVEN_MIN_INTERVAL_MS', async () => {
      process.env.JOBVEN_MIN_INTERVAL_MS = '250';
      const spaced = new JobvenProvider();
      mockGet.mockResolvedValue({ data: EMPTY });

      const first = spaced.search({ query: 'one' });
      const second = spaced.search({ query: 'two' });

      await jest.advanceTimersByTimeAsync(249);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockGet).toHaveBeenCalledTimes(2);

      await Promise.all([first, second]);
    });
  });

  describe('errors', () => {
    it.each([401, 403])(
      'fails a %i as not_configured, logging the reason once without the key',
      async (status) => {
        mockGet.mockRejectedValue(
          axiosError('Request failed', {
            status,
            data: {
              statusCode: status,
              message: 'Invalid API key',
              error: 'Unauthorized',
              requestId: '973de1bf-4d5d-41c5-aece-c60d0e57d3b6',
            },
          }),
        );

        const error = await searchAr().catch((e: unknown) => e);
        await searchAr().catch((e: unknown) => e);

        expect(error).toMatchObject({ kind: 'not_configured', status });
        expect((error as Error).cause).toBeUndefined();
        expect(mockWarn).toHaveBeenCalledTimes(1);
        expect(mockWarn).toHaveBeenCalledWith(
          `Jobven /v1/public/jobs refused the request (HTTP ${status}): Invalid API key`,
        );
        expect(inspect(error, { depth: 20, showHidden: true })).not.toContain(
          KEY,
        );
        expect(provider.canSearch()).toBe(true);
      },
    );

    it('blanks the key out of a reason the body echoes', async () => {
      mockGet.mockRejectedValueOnce(
        axiosError('Request failed with status code 400', {
          status: 400,
          data: { message: `Bad request for key ${KEY}` },
        }),
      );

      const error = await searchAr().catch((e: unknown) => e);

      expect(error).toMatchObject({ kind: 'http', status: 400 });
      expect(mockWarn).toHaveBeenCalledWith(
        'Jobven /v1/public/jobs error: HTTP 400: Request failed with status code 400 (Bad request for key [redacted])',
      );
      expect(allLogs()).not.toContain(KEY);
    });

    it('fails invalid_response, warning, when no job of a page can be read', async () => {
      mockGet.mockResolvedValueOnce(
        response([job({ title: '' }), job({ id: null })]),
      );

      const error = await searchAr().catch((e: unknown) => e);

      expect(error).toMatchObject({
        kind: 'invalid_response',
        message: 'Jobven: none of the 2 jobs of the page could be read',
      });
      expect(mockWarn).toHaveBeenCalledWith(
        'Jobven: none of the 2 jobs of the page could be read',
      );
    });

    it('fails invalid_response when data is not an array', async () => {
      mockGet.mockResolvedValueOnce({ data: { jobs: [] } });

      const error = await searchAr().catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('invalid_response');
      expect(mockWarn).toHaveBeenCalledWith(
        'Jobven returned unexpected response structure',
      );
    });
  });
});
