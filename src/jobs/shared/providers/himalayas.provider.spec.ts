import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  DEFAULT_HIMALAYAS_QUERY_TTL_MS,
  HIMALAYAS_PAGING,
  HimalayasProvider,
  himalayasJobId,
  himalayasLocationText,
  mostJuniorSeniority,
} from './himalayas.provider';
import { MAX_LISTING_DESCRIPTION_LENGTH } from '../postings/listing-normalizers';
import { JobProviderError } from '../errors/job-errors';

// Mock axios: the real Himalayas API is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const mockWarn = jest.fn();
const mockDebug = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: jest.fn(),
    error: jest.fn(),
    debug: mockDebug,
    verbose: jest.fn(),
  })),
}));

/** Real `GET /jobs/api/search?q=software%20developer&country=AR` responses. */
function fixture(name: string): { jobs: Array<Record<string, unknown>> } {
  return JSON.parse(
    readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8'),
  ) as { jobs: Array<Record<string, unknown>> };
}
const SEARCH_AR = fixture('himalayas-search-ar');
const SEARCH_AR_RESTRICTED = fixture('himalayas-search-ar-exclude-worldwide');

/** One job based on a real one, with overrides. */
function job(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...SEARCH_AR.jobs[3], ...overrides };
}

function response(jobs: unknown[]) {
  return { data: { totalCount: jobs.length, offset: 0, limit: 20, jobs } };
}

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(
  message: string,
  options: {
    status?: number;
    code?: string;
    headers?: Record<string, string>;
  } = {},
): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    code: options.code,
    response:
      options.status === undefined
        ? undefined
        : { status: options.status, headers: options.headers ?? {} },
  });
}

/** Settles a promise while fake timers drive the retry delay. */
async function settleWithTimers(promise: Promise<unknown>): Promise<unknown> {
  const settled = promise.catch((error: unknown) => error);
  await jest.runAllTimersAsync();
  return settled;
}

describe('HimalayasProvider', () => {
  let provider: HimalayasProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    delete process.env.HIMALAYAS_API_BASE_URL;
    delete process.env.HIMALAYAS_QUERY_TTL_MS;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.HIMALAYAS_MIN_INTERVAL_MS = '0';
    mockWarn.mockClear();
    mockDebug.mockClear();

    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new HimalayasProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe('configuration', () => {
    it('exposes its source, attribution and syndication terms', () => {
      expect(provider.source).toBe('himalayas');
      expect(provider.attributionName).toBe('Himalayas');
      expect(provider.syndicationAllowed).toBe(false);
    });

    it('supports the country search filter only (every job is remote)', () => {
      expect(provider.supportedSearchFilters).toEqual(['country']);
    });

    it('calls the public API with a descriptive User-Agent and a 15 s timeout', () => {
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://himalayas.app',
        timeout: 15000,
        headers: {
          'User-Agent': expect.stringContaining('Curri'),
          Accept: 'application/json',
        },
      });
    });

    it('reads the base URL from HIMALAYAS_API_BASE_URL', () => {
      process.env.HIMALAYAS_API_BASE_URL = 'http://localhost:4010';
      new HimalayasProvider();

      expect(axios.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ baseURL: 'http://localhost:4010' }),
      );
    });

    it('keeps query-log entries 6 hours unless HIMALAYAS_QUERY_TTL_MS says otherwise', () => {
      expect(provider.queryLogTtlMs).toBe(DEFAULT_HIMALAYAS_QUERY_TTL_MS);
      expect(DEFAULT_HIMALAYAS_QUERY_TTL_MS).toBe(6 * 60 * 60 * 1000);

      process.env.HIMALAYAS_QUERY_TTL_MS = '60000';
      expect(new HimalayasProvider().queryLogTtlMs).toBe(60000);

      for (const invalid of ['0', '-5', 'soon']) {
        process.env.HIMALAYAS_QUERY_TTL_MS = invalid;
        expect(new HimalayasProvider().queryLogTtlMs).toBe(
          DEFAULT_HIMALAYAS_QUERY_TTL_MS,
        );
      }
    });

    it('has no single-job endpoint', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  describe('search request', () => {
    it('sends q and the ISO country of the query, first page only', async () => {
      mockGet.mockResolvedValueOnce(response([]));

      await provider.search({
        query: 'software developer',
        filters: { country: 'AR', remote: true },
      });

      expect(mockGet).toHaveBeenCalledWith('/jobs/api/search', {
        params: { q: 'software developer', country: 'AR' },
        signal: undefined,
      });
    });

    it.each([undefined, 'ar', 'Argentina', 'ZZ'])(
      'sends no country for %p',
      async (country) => {
        mockGet.mockResolvedValueOnce(response([]));

        await provider.search({ query: 'react', filters: { country } });

        expect(mockGet).toHaveBeenCalledWith('/jobs/api/search', {
          params: { q: 'react' },
          signal: undefined,
        });
      },
    );
  });

  describe('paging', () => {
    /** `count` distinct jobs of the real response shape. */
    function jobs(count: number, overrides: Record<string, unknown> = {}) {
      return Array.from({ length: count }, (_, index) =>
        job({
          guid: `https://himalayas.app/companies/acme/jobs/role-${index}`,
          ...overrides,
        }),
      );
    }

    it('pages 20 jobs at a time, at most 5 pages', () => {
      expect(provider.paging).toEqual({ pageSize: 20, maxPages: 5 });
      expect(provider.paging).toBe(HIMALAYAS_PAGING);
    });

    it('sends the 1-based page after the first and reads hasMore from totalCount', async () => {
      mockGet
        .mockResolvedValueOnce({ data: { totalCount: 45, jobs: jobs(20) } })
        .mockResolvedValueOnce({ data: { totalCount: 45, jobs: jobs(5) } });

      const second = await provider.searchPage(
        { query: 'react', filters: { country: 'AR' } },
        { page: 2 },
      );
      const third = await provider.searchPage({ query: 'react' }, { page: 3 });

      expect(mockGet.mock.calls).toEqual([
        [
          '/jobs/api/search',
          {
            params: { q: 'react', country: 'AR', page: '2' },
            signal: undefined,
          },
        ],
        [
          '/jobs/api/search',
          { params: { q: 'react', page: '3' }, signal: undefined },
        ],
      ]);
      expect(second).toMatchObject({ hasMore: true });
      expect(second.listings).toHaveLength(20);
      expect(third).toMatchObject({ hasMore: false });
    });

    it('reads hasMore and the newest date before skipping volunteer roles', async () => {
      const volunteers = jobs(20, { employmentType: 'Volunteer' });
      volunteers[4].pubDate = 1_800_000_000;
      mockGet.mockResolvedValueOnce({
        data: { totalCount: 100, jobs: volunteers },
      });

      await expect(
        provider.searchPage({ query: 'react' }, { page: 1 }),
      ).resolves.toEqual({
        listings: [],
        hasMore: true,
        newestPostedAt: new Date(1_800_000_000 * 1000),
      });
    });

    it('takes a full page as more without a totalCount', async () => {
      mockGet
        .mockResolvedValueOnce({ data: { jobs: jobs(20) } })
        .mockResolvedValueOnce({ data: { jobs: jobs(19) } });

      const full = await provider.searchPage({ query: 'q' }, { page: 1 });
      const short = await provider.searchPage({ query: 'q' }, { page: 2 });

      expect(full.hasMore).toBe(true);
      expect(short.hasMore).toBe(false);
    });

    it('passes the call options through and search reads the first page', async () => {
      mockGet.mockResolvedValueOnce(response(jobs(3)));
      const signal = new AbortController().signal;

      const listings = await provider.search({ query: 'q' }, { signal });

      expect(listings).toHaveLength(3);
      expect(mockGet).toHaveBeenCalledWith('/jobs/api/search', {
        params: { q: 'q' },
        signal,
      });
    });
  });

  describe('mapping the saved real responses', () => {
    it('maps every job but the volunteer roles', async () => {
      mockGet.mockResolvedValueOnce({ data: SEARCH_AR });

      const listings = await provider.search({ query: 'software developer' });

      const volunteers = SEARCH_AR.jobs.filter(
        (raw) => raw.employmentType === 'Volunteer',
      );
      expect(volunteers).toHaveLength(2);
      expect(listings).toHaveLength(SEARCH_AR.jobs.length - 2);
      expect(listings.every((listing) => listing.source === 'himalayas')).toBe(
        true,
      );
      expect(new Set(listings.map((listing) => listing.id)).size).toBe(
        listings.length,
      );
      expect(listings.every((listing) => /^[a-z0-9-]+$/.test(listing.id))).toBe(
        true,
      );
    });

    it('maps a job restricted to many countries', async () => {
      mockGet.mockResolvedValueOnce({ data: SEARCH_AR });

      const [canonical] = await provider.search({
        query: 'software developer',
      });

      expect(canonical).toMatchObject({
        id: 'canonical--software-developer-backend-saas',
        title: 'Software Developer (Backend SaaS)',
        company: 'Canonical',
        url: 'https://himalayas.app/companies/canonical/jobs/software-developer-backend-saas',
        location: 'Remote: Antigua & Barbuda, Argentina +33',
        isRemote: true,
        employmentType: 'FULLTIME',
        remoteScope: 'restricted',
        seniority: 'mid',
        postedDate: new Date(1789810662 * 1000),
        expiresAt: new Date(1794994661 * 1000),
        timezoneRestrictions: [-10, -9, -8, -7, -6, -5, -4, -3.5, -3, -2, 14],
      });
      expect(canonical.locationRestrictions).toHaveLength(35);
      expect(canonical.locationRestrictions).toEqual(
        expect.arrayContaining(['AG', 'AR', 'BR', 'US', 'KN', 'VC']),
      );
      expect(canonical.salaryMin).toBeUndefined();
      expect(canonical.salaryCurrency).toBeUndefined();
    });

    it('maps worldwide and single-country jobs and annual salaries', async () => {
      mockGet.mockResolvedValueOnce({ data: SEARCH_AR });

      const listings = await provider.search({ query: 'software developer' });
      const byId = new Map(listings.map((listing) => [listing.id, listing]));

      expect(
        byId.get('amperity--senior-software-development-engineer'),
      ).toMatchObject({
        location: 'Remote: Argentina',
        remoteScope: 'restricted',
        locationRestrictions: ['AR'],
        seniority: 'senior',
      });
      expect(byId.get('federato--senior-software-engineer')).toMatchObject({
        location: 'Remote, worldwide',
        remoteScope: 'worldwide',
        locationRestrictions: [],
        salaryMin: 170000,
        salaryMax: 210000,
        salaryCurrency: 'USD',
      });
      expect(
        byId.get('chaingpt--ai-native-software-engineer-early-career-americas'),
      ).toMatchObject({ employmentType: 'CONTRACTOR', seniority: 'entry' });
    });

    it('maps the restricted-only response, monthly and hourly pay included', async () => {
      mockGet.mockResolvedValueOnce({ data: SEARCH_AR_RESTRICTED });

      const listings = await provider.search({ query: 'software developer' });
      const byId = new Map(listings.map((listing) => [listing.id, listing]));

      expect(listings).toHaveLength(SEARCH_AR_RESTRICTED.jobs.length);
      expect(
        listings.every((listing) => listing.remoteScope === 'restricted'),
      ).toBe(true);
      expect(byId.get('enumerate--php-react-software-engineer')).toMatchObject({
        salaryMin: 36000,
        salaryMax: 42000,
        salaryCurrency: 'USD',
        location: 'Remote: Argentina, Bolivia +18',
      });
      expect(
        byId.get(
          'terac--latam-software-engineers-coding-tasks-for-ai-evaluation',
        )?.seniority,
      ).toBe('mid');
      expect(
        byId.get('amplemarket--senior-backend-software-engineer')
          ?.locationRestrictions,
      ).toHaveLength(194);
    });

    it('turns the HTML description into plain text', async () => {
      mockGet.mockResolvedValueOnce({ data: SEARCH_AR });

      const listings = await provider.search({ query: 'software developer' });

      for (const listing of listings) {
        expect(listing.description).not.toMatch(/<[a-z/][^>]*>/i);
        expect(listing.description).not.toMatch(/&(amp|nbsp|lt|gt|#\d+);/);
        expect(listing.description.length).toBeGreaterThan(100);
        expect(listing.description.length).toBeLessThanOrEqual(
          MAX_LISTING_DESCRIPTION_LENGTH,
        );
      }
      expect(listings[0].description).toMatch(/\n- /);
    });
  });

  describe('field rules', () => {
    async function mapOne(overrides: Record<string, unknown>) {
      mockGet.mockResolvedValueOnce(response([job(overrides)]));
      const [listing] = await provider.search({ query: 'q' });
      return listing;
    }

    it.each([
      ['Full Time', 'FULLTIME'],
      ['Part Time', 'PARTTIME'],
      ['Contractor', 'CONTRACTOR'],
      ['Intern', 'INTERN'],
      ['Internship', 'INTERN'],
      ['Temporary', undefined],
      [null, undefined],
    ])('maps employmentType %p to %p', async (label, expected) => {
      expect((await mapOne({ employmentType: label })).employmentType).toBe(
        expected,
      );
    });

    it('skips volunteer roles in any spelling', async () => {
      mockGet.mockResolvedValueOnce(
        response([job({ employmentType: 'volunteer' }), job()]),
      );

      await expect(provider.search({ query: 'q' })).resolves.toHaveLength(1);
    });

    it.each([
      ['annual', 1, 'year'],
      ['monthly', 12, 'month'],
      ['weekly', 52, 'week'],
      ['daily', 260, 'day'],
      ['hourly', 2080, 'hour'],
    ])(
      'annualizes a %s salary, posted per %s',
      async (period, multiplier, posted) => {
        const listing = await mapOne({
          minSalary: 25,
          maxSalary: 30.5,
          salaryPeriod: period,
          currency: 'EUR',
        });

        expect(listing.salaryMin).toBe(Math.round(25 * multiplier));
        expect(listing.salaryMax).toBe(Math.round(30.5 * multiplier));
        expect(listing.salaryCurrency).toBe('EUR');
        expect(listing.salaryPeriod).toBe(posted);
      },
    );

    it('drops the amounts of an unknown period and non-numbers', async () => {
      const unknownPeriod = await mapOne({
        minSalary: 5000,
        maxSalary: 6000,
        salaryPeriod: 'per project',
        currency: 'USD',
      });
      const noPeriod = await mapOne({ minSalary: 5000, salaryPeriod: null });
      const notANumber = await mapOne({
        minSalary: 'a lot',
        maxSalary: 90000,
        salaryPeriod: 'annual',
      });

      expect(unknownPeriod.salaryMin).toBeUndefined();
      expect(unknownPeriod.salaryMax).toBeUndefined();
      expect(noPeriod.salaryMin).toBeUndefined();
      expect(notANumber.salaryMin).toBeUndefined();
      expect(notANumber.salaryMax).toBe(90000);
    });

    it('lists up to three countries by name, alphabetically', async () => {
      expect(
        (
          await mapOne({
            locationRestrictions: ['Chile', 'Argentina', 'Brazil'],
          })
        ).location,
      ).toBe('Remote: Argentina, Brazil, Chile');
    });

    it('drops unknown country names and logs each once', async () => {
      mockGet.mockResolvedValue(
        response([
          job({ locationRestrictions: ['Atlantis', 'Argentina', 'Atlantis'] }),
        ]),
      );

      const [first] = await provider.search({ query: 'q' });
      await provider.search({ query: 'q' });

      expect(first.locationRestrictions).toEqual(['AR']);
      expect(first.remoteScope).toBe('restricted');
      const logged = mockDebug.mock.calls.filter(([message]: [string]) =>
        message.includes('Atlantis'),
      );
      expect(logged).toHaveLength(1);
    });

    it('reports an unknown reach when no listed country is known', async () => {
      const listing = await mapOne({ locationRestrictions: ['Atlantis'] });

      expect(listing).toMatchObject({
        remoteScope: 'unknown',
        locationRestrictions: [],
        location: 'Remote',
      });
    });

    it('keeps finite time zone offsets only', async () => {
      expect(
        (await mapOne({ timezoneRestrictions: [-3, 'x', null, 5.5] }))
          .timezoneRestrictions,
      ).toEqual([-3, 5.5]);
    });

    it('marks a missing pubDate invalid and leaves expiresAt out without expiryDate', async () => {
      const listing = await mapOne({ pubDate: null, expiryDate: undefined });

      expect(Number.isNaN(listing.postedDate.getTime())).toBe(true);
      expect(listing.expiresAt).toBeUndefined();
    });

    it('falls back to the excerpt and to placeholders', async () => {
      const listing = await mapOne({
        title: '  ',
        companyName: null,
        description: '',
        excerpt: 'Short excerpt.',
      });

      expect(listing).toMatchObject({
        title: 'Untitled Position',
        company: 'Unknown Company',
        description: 'Short excerpt.',
      });
    });

    it('caps very long descriptions', async () => {
      const listing = await mapOne({
        description: `<p>${'word '.repeat(5000)}</p>`,
      });

      expect(listing.description).toHaveLength(MAX_LISTING_DESCRIPTION_LENGTH);
      expect(listing.description.endsWith('…')).toBe(true);
    });

    it('skips a job whose page is on another host', async () => {
      mockGet.mockResolvedValueOnce(
        response([
          job({
            guid: 'https://evil.example/companies/acme/jobs/dev',
            applicationLink: 'https://evil.example/companies/acme/jobs/dev',
          }),
        ]),
      );

      await expect(provider.search({ query: 'q' })).resolves.toEqual([]);
    });

    it('also accepts job pages on the configured API host', async () => {
      process.env.HIMALAYAS_API_BASE_URL = 'http://localhost:4010';
      const local = new HimalayasProvider();
      mockGet.mockResolvedValueOnce(
        response([
          job({ guid: 'http://localhost:4010/companies/acme/jobs/dev' }),
        ]),
      );

      const [listing] = await local.search({ query: 'q' });

      expect(listing.id).toBe('acme--dev');
    });

    it('takes the job page from applicationLink when guid is missing, and skips jobs without one', async () => {
      mockGet.mockResolvedValueOnce(
        response([
          job({
            guid: undefined,
            applicationLink: 'https://himalayas.app/companies/acme/jobs/dev',
          }),
          job({ guid: 'https://example.com/apply', applicationLink: '' }),
          job({ guid: 'javascript:alert(1)', applicationLink: null }),
          null,
          'not a job',
        ]),
      );

      const listings = await provider.search({ query: 'q' });

      expect(listings.map((listing) => [listing.id, listing.url])).toEqual([
        ['acme--dev', 'https://himalayas.app/companies/acme/jobs/dev'],
      ]);
    });
  });

  describe('errors', () => {
    it('throws invalid_response when jobs is not an array', async () => {
      mockGet.mockResolvedValueOnce({ data: { jobs: 'none' } });

      const error = await provider.search({ query: 'q' }).catch((e) => e);

      expect(error).toBeInstanceOf(JobProviderError);
      expect((error as JobProviderError).kind).toBe('invalid_response');
    });

    it('fails fast on 429 as rate_limited', async () => {
      mockGet.mockRejectedValueOnce(axiosError('Too Many', { status: 429 }));

      const error = await provider.search({ query: 'q' }).catch((e) => e);

      expect((error as JobProviderError).kind).toBe('rate_limited');
      expect((error as JobProviderError).status).toBe(429);
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it.each([400, 404, 408])('fails fast on HTTP %s', async (status) => {
      mockGet.mockRejectedValueOnce(axiosError('Client error', { status }));

      const error = await provider.search({ query: 'q' }).catch((e) => e);

      expect((error as JobProviderError).kind).toBe('http');
      expect((error as JobProviderError).status).toBe(status);
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('retries a 5xx once, one second later, and then succeeds', async () => {
      jest.useFakeTimers();
      mockGet
        .mockRejectedValueOnce(axiosError('Bad Gateway', { status: 502 }))
        .mockResolvedValueOnce(response([job()]));

      const pending = provider.search({ query: 'q' });
      await jest.advanceTimersByTimeAsync(999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);

      await expect(pending).resolves.toHaveLength(1);
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('gives up after one retry of a network error', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValue(axiosError('reset', { code: 'ECONNRESET' }));

      const error = await settleWithTimers(provider.search({ query: 'q' }));

      expect((error as JobProviderError).kind).toBe('http');
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('reports a request timeout as timeout after its retry', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValue(
        axiosError('timeout', { code: 'ECONNABORTED' }),
      );

      const error = await settleWithTimers(provider.search({ query: 'q' }));

      expect((error as JobProviderError).kind).toBe('timeout');
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('does not retry an error that is not from the HTTP client', async () => {
      mockGet.mockRejectedValueOnce(new Error('boom'));

      const error = await provider.search({ query: 'q' }).catch((e) => e);

      expect((error as JobProviderError).kind).toBe('http');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('pauses every request after a 429 for its Retry-After', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValueOnce(
        axiosError('Too Many', {
          status: 429,
          headers: { 'retry-after': '45' },
        }),
      );
      await provider.search({ query: 'one' }).catch(() => undefined);
      mockGet.mockResolvedValue(response([]));

      // A caller that cannot wait 45 s is refused without a request.
      const refused = await provider
        .search({ query: 'two' }, { deadline: Date.now() + 10_000 })
        .catch((e: unknown) => e);
      expect((refused as JobProviderError).kind).toBe('rate_limited');
      expect(mockGet).toHaveBeenCalledTimes(1);

      const patient = provider.search({ query: 'three' });
      await jest.advanceTimersByTimeAsync(44_999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await expect(patient).resolves.toEqual([]);
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('pauses 60 s after a 429 without Retry-After and refuses the queued calls that cannot wait', async () => {
      jest.useFakeTimers();
      process.env.HIMALAYAS_MIN_INTERVAL_MS = '1000';
      const spaced = new HimalayasProvider();
      mockGet
        .mockRejectedValueOnce(axiosError('Too Many', { status: 429 }))
        .mockResolvedValue(response([]));

      const first = spaced.search({ query: 'one' }).catch((e: unknown) => e);
      const hurried = spaced
        .search({ query: 'two' }, { deadline: Date.now() + 10_000 })
        .catch((e: unknown) => e);
      const patient = spaced.search({ query: 'three' });
      await jest.advanceTimersByTimeAsync(0);

      expect(((await first) as JobProviderError).kind).toBe('rate_limited');
      expect(((await hurried) as JobProviderError).kind).toBe('rate_limited');
      expect(mockGet).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(59_999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await expect(patient).resolves.toEqual([]);
    });

    it('passes the abort signal and stops retrying once it is aborted', async () => {
      jest.useFakeTimers();
      const controller = new AbortController();
      mockGet.mockImplementation(() => {
        controller.abort();
        return Promise.reject(axiosError('canceled', { code: 'ERR_CANCELED' }));
      });

      const error = await settleWithTimers(
        provider.search({ query: 'q' }, { signal: controller.signal }),
      );

      expect(mockGet).toHaveBeenCalledWith('/jobs/api/search', {
        params: { q: 'q' },
        signal: controller.signal,
      });
      expect((error as JobProviderError).kind).toBe('timeout');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });
  });

  describe('request spacing', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    it('frees the turns of calls aborted while waiting', async () => {
      process.env.HIMALAYAS_MIN_INTERVAL_MS = '1000';
      const spaced = new HimalayasProvider();
      mockGet.mockResolvedValue(response([]));
      await spaced.search({ query: 'first' });

      const controllers = [1, 2, 3, 4, 5].map(() => new AbortController());
      const aborted = controllers.map((controller) =>
        spaced
          .search({ query: 'aborted' }, { signal: controller.signal })
          .catch((e: unknown) => e),
      );
      await jest.advanceTimersByTimeAsync(100);
      controllers.forEach((controller) => controller.abort());
      for (const outcome of await Promise.all(aborted)) {
        expect((outcome as JobProviderError).kind).toBe('timeout');
      }

      const next = spaced.search({ query: 'next' });
      await jest.advanceTimersByTimeAsync(900);
      await expect(next).resolves.toEqual([]);
      // One request for "first", one for "next", none for the aborted calls.
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('refuses a call that could not start before its deadline, without a request', async () => {
      process.env.HIMALAYAS_MIN_INTERVAL_MS = '1000';
      const spaced = new HimalayasProvider();
      mockGet.mockResolvedValue(response([]));
      await spaced.search({ query: 'first' });
      const queued = spaced.search({ query: 'queued' });

      const refused = await spaced
        .search({ query: 'late' }, { deadline: Date.now() + 1500 })
        .catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(1000);

      expect((refused as JobProviderError).kind).toBe('timeout');
      await expect(queued).resolves.toEqual([]);
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('starts concurrent requests a second apart by default', async () => {
      delete process.env.HIMALAYAS_MIN_INTERVAL_MS;
      const spaced = new HimalayasProvider();
      mockGet.mockResolvedValue(response([]));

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

    it('honours HIMALAYAS_MIN_INTERVAL_MS', async () => {
      process.env.HIMALAYAS_MIN_INTERVAL_MS = '250';
      const spaced = new HimalayasProvider();
      mockGet.mockResolvedValue(response([]));

      const first = spaced.search({ query: 'one' });
      const second = spaced.search({ query: 'two' });

      await jest.advanceTimersByTimeAsync(249);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockGet).toHaveBeenCalledTimes(2);

      await Promise.all([first, second]);
    });

    it('does not space requests when the interval is 0', async () => {
      mockGet.mockResolvedValue(response([]));

      await Promise.all([
        provider.search({ query: 'one' }),
        provider.search({ query: 'two' }),
      ]);

      expect(mockGet).toHaveBeenCalledTimes(2);
    });
  });
});

describe('himalayasJobId', () => {
  it.each([
    [
      'https://himalayas.app/companies/canonical/jobs/software-developer-backend-saas',
      'canonical--software-developer-backend-saas',
    ],
    [
      'https://himalayas.app/companies/Blend360/jobs/senior-software-engineer-c-3050994240/',
      'blend360--senior-software-engineer-c-3050994240',
    ],
  ])('turns %s into %s', (url, id) => {
    expect(himalayasJobId(url)).toBe(id);
  });

  it.each([
    'https://himalayas.app/jobs/software-developer',
    'https://himalayas.app/companies/acme',
    'https://himalayas.app/companies/a--b/jobs/c',
    'https://himalayas.app/companies/acme/jobs/dev/extra',
    'https://evil.example/companies/acme/jobs/dev',
    'https://himalayas.app.evil.example/companies/acme/jobs/dev',
    'not a url',
  ])('returns null for %s', (url) => {
    expect(himalayasJobId(url)).toBeNull();
  });

  it('accepts the hosts it is given', () => {
    expect(
      himalayasJobId('http://localhost:4010/companies/acme/jobs/dev', [
        'himalayas.app',
        'localhost',
      ]),
    ).toBe('acme--dev');
  });
});

describe('himalayasLocationText', () => {
  it('names up to three countries and counts the rest', () => {
    expect(himalayasLocationText([])).toBe('Remote, worldwide');
    expect(himalayasLocationText(['BR', 'AR'])).toBe(
      'Remote: Argentina, Brazil',
    );
    expect(himalayasLocationText(['UY', 'BR', 'AR', 'CL', 'CO'])).toBe(
      'Remote: Argentina, Brazil +3',
    );
  });
});

describe('mostJuniorSeniority', () => {
  it.each([
    [['Entry-level'], 'entry'],
    [['Mid-level'], 'mid'],
    [['Senior'], 'senior'],
    [['Manager'], 'lead'],
    [['Director'], 'director'],
    [['Executive'], 'director'],
    [['Intern'], 'intern'],
    [['Internship'], 'intern'],
    [['Senior', 'Mid-level'], 'mid'],
    [['Director', 'Entry Level'], 'entry'],
    [['Wizard'], undefined],
    [[], undefined],
    ['Senior', undefined],
  ])('maps %p to %p', (labels, expected) => {
    expect(mostJuniorSeniority(labels)).toBe(expected);
  });
});
