import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import { inspect } from 'util';
import {
  DEFAULT_THEIRSTACK_MAX_AGE_DAYS,
  DEFAULT_THEIRSTACK_QUERY_TTL_MS,
  THEIRSTACK_MAX_THROTTLE_WAIT_MS,
  THEIRSTACK_PAGING,
  TheirStackProvider,
  markdownToText,
  theirStackWaitMs,
} from './theirstack.provider';
import { JobProviderError } from '../errors/job-errors';
import { MAX_LISTING_DESCRIPTION_LENGTH } from '../postings/listing-normalizers';
import { DEFAULT_QUOTA_RECHECK_MS } from './provider-allowance';

// Mock axios: TheirStack is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ post: jest.fn() })),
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

const KEY = 'test-theirstack-key-0123456789';
const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-10-15T12:00:00Z');

/** The partition key TheirStack puts in `RateLimit`: hex of "user:<email>". */
const PK = Buffer.from('user:someone@example.com').toString('hex');

type TheirStackPage = {
  metadata: Record<string, unknown>;
  data: Array<Record<string, unknown>>;
};

function fixture(name: string): TheirStackPage {
  return JSON.parse(
    readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8'),
  ) as TheirStackPage;
}

/**
 * Real `POST /v1/jobs/search` answers for "frontend developer": remote
 * jobs (company objects, locations and keywords trimmed) and Argentina
 * (none in 14 days).
 */
const SEARCH_REMOTE = fixture('theirstack-search-remote');
const SEARCH_AR = fixture('theirstack-search-ar');

/** One job based on a real one, with overrides. */
function job(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...SEARCH_REMOTE.data[0], ...overrides };
}

function response(jobs: unknown[], truncated = 0) {
  return {
    data: {
      metadata: {
        total_results: null,
        truncated_results: truncated,
        truncated_companies: 0,
        total_companies: null,
      },
      data: jobs,
    },
  };
}

/** `count` distinct jobs. */
function jobs(count: number): Array<Record<string, unknown>> {
  return Array.from({ length: count }, (_, index) => job({ id: index + 1 }));
}

/** A `RateLimit` header with `[remaining, reset]` per window. */
function rateLimit(...windows: Array<[number, number]>): string {
  const names = ['per-second', 'per-minute', 'per-hour', 'per-day'];
  return windows
    .map(([r, t], index) => `"${names[index]}";r=${r};t=${t};pk=${PK}`)
    .join(', ');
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
    // An AxiosError carries the request, its Authorization header included.
    config: { headers: { Authorization: `Bearer ${KEY}` } },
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

describe('TheirStackProvider', () => {
  let provider: TheirStackProvider;
  let mockPost: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.THEIRSTACK_API_KEY = KEY;
    delete process.env.THEIRSTACK_QUERY_TTL_MS;
    delete process.env.THEIRSTACK_MAX_AGE_DAYS;
    delete process.env.JOBS_PROVIDER_QUOTA_RECHECK_MS;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.THEIRSTACK_MIN_INTERVAL_MS = '0';
    jest.useFakeTimers({ now: NOW });
    mockWarn.mockClear();
    mockLog.mockClear();
    mockDebug.mockClear();

    mockPost = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ post: mockPost });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new TheirStackProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  const searchRemote = () =>
    provider.searchPage(
      { query: 'frontend developer', filters: { remote: true } },
      { page: 1 },
    );

  /** The body of the `index`th POST. */
  const sentBody = (index = 0) =>
    mockPost.mock.calls[index][1] as Record<string, unknown>;

  describe('configuration', () => {
    it('is metered: off the public board, no attribution', () => {
      expect(provider.source).toBe('theirstack');
      expect(provider.metered).toBe(true);
      expect(provider.publicBoard).toBe(false);
      expect(provider).not.toHaveProperty('attributionName');
    });

    it('allows syndication: its terms allow indexable job pages', () => {
      expect(provider.syndicationAllowed).toBe(true);
    });

    it('supports the country and remote search filters', () => {
      expect(provider.supportedSearchFilters).toEqual(['country', 'remote']);
    });

    it('pages 25 jobs at a time, at most 3 pages', () => {
      expect(provider.paging).toBe(THEIRSTACK_PAGING);
      expect(THEIRSTACK_PAGING).toEqual({ pageSize: 25, maxPages: 3 });
    });

    it('calls api.theirstack.com with a descriptive User-Agent and a 15 s timeout', () => {
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://api.theirstack.com',
        timeout: 15000,
        headers: {
          'User-Agent': expect.stringContaining('Curri'),
          Accept: 'application/json',
        },
      });
    });

    it('keeps query-log entries 24 hours unless THEIRSTACK_QUERY_TTL_MS says otherwise', () => {
      expect(provider.queryLogTtlMs).toBe(DEFAULT_THEIRSTACK_QUERY_TTL_MS);
      expect(DEFAULT_THEIRSTACK_QUERY_TTL_MS).toBe(24 * HOUR);

      process.env.THEIRSTACK_QUERY_TTL_MS = '3600000';
      expect(new TheirStackProvider().queryLogTtlMs).toBe(HOUR);
    });

    it('has no single-job lookup', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
    });

    it('fails as not_configured, sending nothing, without THEIRSTACK_API_KEY', async () => {
      delete process.env.THEIRSTACK_API_KEY;
      const unconfigured = new TheirStackProvider();

      const error = await unconfigured
        .search({ query: 'frontend developer' })
        .catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('not_configured');
      expect(mockPost).not.toHaveBeenCalled();
      expect(mockWarn).toHaveBeenCalledWith(
        'THEIRSTACK_API_KEY is not set: TheirStack calls are disabled',
      );
    });
  });

  describe('search request', () => {
    it('POSTs the title words, a 30-day window and 25 jobs of page 0 with the key as Bearer', async () => {
      mockPost.mockResolvedValueOnce({ data: SEARCH_AR });

      await provider.search({ query: ' frontend developer ' });

      expect(mockPost).toHaveBeenCalledWith(
        '/v1/jobs/search',
        {
          job_title_or: ['frontend developer'],
          posted_at_max_age_days: DEFAULT_THEIRSTACK_MAX_AGE_DAYS,
          limit: 25,
          page: 0,
        },
        { signal: undefined, headers: { Authorization: `Bearer ${KEY}` } },
      );
      expect(DEFAULT_THEIRSTACK_MAX_AGE_DAYS).toBe(30);
    });

    it('narrows to the Location country and to remote work', async () => {
      mockPost.mockResolvedValue({ data: SEARCH_AR });

      await provider.search({
        query: 'frontend developer',
        filters: { country: 'AR', remote: true },
      });
      await provider.search({
        query: 'frontend developer',
        filters: { country: 'not a code', remote: false },
      });

      expect(sentBody(0)).toMatchObject({
        job_country_code_or: ['AR'],
        workplace_types_or: ['remote'],
      });
      expect(sentBody(1)).not.toHaveProperty('job_country_code_or');
      expect(sentBody(1)).not.toHaveProperty('workplace_types_or');
    });

    it('reads the window from THEIRSTACK_MAX_AGE_DAYS', async () => {
      process.env.THEIRSTACK_MAX_AGE_DAYS = '7';
      mockPost.mockResolvedValueOnce({ data: SEARCH_AR });

      await new TheirStackProvider().search({ query: 'frontend developer' });

      expect(sentBody()).toMatchObject({ posted_at_max_age_days: 7 });
    });

    it('can search while credits last', () => {
      expect(provider.canSearch()).toBe(true);
    });
  });

  describe('mapping the saved real response', () => {
    it('maps both remote jobs', async () => {
      mockPost.mockResolvedValueOnce({ data: SEARCH_REMOTE });

      const { listings } = await searchRemote();

      expect(listings).toHaveLength(2);
      expect(listings[0]).toMatchObject({
        id: '883562194',
        title: 'Frontend Developer (Open for React or Angular)',
        company: 'Accion Labs',
        url: 'http://ph.indeed.com/job/frontend-developer-open-react-or-angular-a92f56e6cbf0825e',
        location: 'Quezon City',
        isRemote: true,
        remoteScope: 'unknown',
        employmentType: 'FULLTIME',
        seniority: 'mid',
        source: 'theirstack',
      });
      expect(listings[0].postedDate.toISOString()).toBe(
        '2026-10-14T00:00:00.000Z',
      );
      expect(listings[0].country).toBeUndefined();
      expect(listings[0].salaryMin).toBeUndefined();
      expect(listings[1]).toMatchObject({
        id: '884225882',
        company: 'Etteplan',
        url: 'https://www.linkedin.com/jobs/view/4345200203/',
        location: 'Wrocław, Dolnośląskie',
      });
    });

    it('turns the markdown descriptions into plain text', async () => {
      mockPost.mockResolvedValueOnce({ data: SEARCH_REMOTE });

      const { listings } = await searchRemote();

      expect(listings[0].description).toMatch(/^Qualifications\n\n- Diploma/);
      expect(listings[0].description).toContain(
        '- Experience with Metadata-Driven UI is a strong advantage.',
      );
      for (const listing of listings) {
        expect(listing.description).not.toContain('**');
        expect(listing.description).not.toMatch(/\n{3,}|[ \t]\n/);
      }
      expect(listings[1].description).toContain('\nCloud & Application\n');
    });

    it('reads an empty answer as no jobs', async () => {
      mockPost.mockResolvedValueOnce({ data: SEARCH_AR });

      await expect(
        provider.searchPage(
          { query: 'frontend developer', filters: { country: 'AR' } },
          { page: 1 },
        ),
      ).resolves.toEqual({ listings: [], hasMore: false });
    });
  });

  describe('field rules', () => {
    async function mapOne(overrides: Record<string, unknown>) {
      mockPost.mockResolvedValueOnce(response([job(overrides)]));
      return (await searchRemote()).listings[0];
    }

    it('reads hybrid and on-site jobs in their country', async () => {
      expect(
        await mapOne({ remote: true, hybrid: true, country_code: 'PH' }),
      ).toMatchObject({
        isRemote: false,
        country: 'PH',
        location: 'Quezon City',
      });
      const onSite = await mapOne({ remote: false, country_code: 'pl' });
      expect(onSite).toMatchObject({ isRemote: false, country: 'PL' });
      expect(onSite.remoteScope).toBeUndefined();
    });

    it('falls back to location, then to "Remote", for the location line', async () => {
      expect(
        await mapOne({ long_location: null, location: 'Manila' }),
      ).toMatchObject({ location: 'Manila' });
      expect(await mapOne({ long_location: '', location: null })).toMatchObject(
        { location: 'Remote' },
      );
    });

    it('links the career page first, then the post, then the source', async () => {
      expect(
        await mapOne({ final_url: 'https://careers.example.com/jobs/1' }),
      ).toMatchObject({ url: 'https://careers.example.com/jobs/1' });
      expect(
        await mapOne({
          final_url: 'javascript:alert(1)',
          url: null,
          source_url: 'https://indeed.com/viewjob?jk=1',
        }),
      ).toMatchObject({ url: 'https://indeed.com/viewjob?jk=1' });
    });

    it('names the company from company_object, else company', async () => {
      expect(
        await mapOne({ company_object: null, company: 'Acme' }),
      ).toMatchObject({ company: 'Acme' });
      expect(
        await mapOne({ company_object: { name: ' ' }, company: null }),
      ).toMatchObject({ company: 'Unknown Company' });
    });

    it('keeps annual salaries above zero with their currency', async () => {
      expect(
        await mapOne({
          min_annual_salary: 30000,
          max_annual_salary: 45000.5,
          salary_currency: 'usd',
        }),
      ).toMatchObject({
        salaryMin: 30000,
        salaryMax: 45000.5,
        salaryCurrency: 'USD',
      });
      const none = await mapOne({
        min_annual_salary: 0,
        max_annual_salary: '9',
      });
      expect(none.salaryMin).toBeUndefined();
      expect(none.salaryMax).toBeUndefined();
    });

    it.each([
      ['junior', 'entry'],
      ['mid_level', 'mid'],
      ['senior', 'senior'],
      ['staff', 'lead'],
      ['c_level', 'director'],
      ['unknown', undefined],
    ])('maps the seniority %s to %p', async (seniority, expected) => {
      expect((await mapOne({ seniority })).seniority).toBe(expected);
    });

    it.each([
      [['full_time'], 'FULLTIME'],
      [['part_time', 'full_time'], 'PARTTIME'],
      [['contract'], 'CONTRACTOR'],
      [['freelance'], 'CONTRACTOR'],
      [['temporary'], 'CONTRACTOR'],
      [['internship'], 'INTERN'],
      [['volunteer', 'full_time'], undefined],
      [[], undefined],
    ])(
      'maps the first employment status of %j to %p',
      async (statuses, expected) => {
        expect(
          (await mapOne({ employment_statuses: statuses })).employmentType,
        ).toBe(expected);
      },
    );

    it('dates a job by its posting day, else by when it was found', async () => {
      expect(
        (
          await mapOne({
            date_posted: null,
            discovered_at: '2026-10-14T11:51:24.722000Z',
          })
        ).postedDate.toISOString(),
      ).toBe('2026-10-14T11:51:24.722Z');
      expect(
        (
          await mapOne({ date_posted: null, discovered_at: null })
        ).postedDate.getTime(),
      ).toBeNaN();
    });

    it('skips jobs without an id, a title or a usable URL', async () => {
      mockPost.mockResolvedValueOnce(
        response([
          job({ id: null }),
          job({ id: 2, job_title: ' ' }),
          job({ id: 3, final_url: null, url: 'ftp://x', source_url: null }),
          job({ id: 4 }),
          job({ id: 4 }),
        ]),
      );

      const { listings } = await searchRemote();

      expect(listings.map((listing) => listing.id)).toEqual(['4']);
    });

    it('never reads the hiring team', async () => {
      const listing = await mapOne({
        hiring_team: [
          {
            full_name: 'Jane Recruiter',
            linkedin_url: 'https://www.linkedin.com/in/jane-recruiter',
          },
        ],
      });

      expect(JSON.stringify(listing)).not.toContain('Jane Recruiter');
      expect(JSON.stringify(listing)).not.toContain('jane-recruiter');
    });

    it('caps long descriptions and fills empty ones', async () => {
      const long = await mapOne({ description: 'a'.repeat(20000) });
      expect(long.description).toHaveLength(MAX_LISTING_DESCRIPTION_LENGTH);

      const empty = await mapOne({ description: null });
      expect(empty.description).toBe('No description available.');
    });
  });

  describe('paging', () => {
    const pageRemote = (page: number) =>
      provider.searchPage(
        { query: 'frontend developer', filters: { remote: true } },
        { page },
      );

    it('asks for page n - 1 and has more after a full page', async () => {
      mockPost
        .mockResolvedValueOnce(response(jobs(25)))
        .mockResolvedValueOnce(response(jobs(24)));

      const first = await pageRemote(1);
      const second = await pageRemote(2);

      expect(first.hasMore).toBe(true);
      expect(first.listings).toHaveLength(25);
      expect(second.hasMore).toBe(false);
      expect(sentBody(0)).toMatchObject({ page: 0, limit: 25 });
      expect(sentBody(1)).toMatchObject({ page: 1, limit: 25 });
    });

    it('never goes past page 3', async () => {
      await expect(pageRemote(4)).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockPost).not.toHaveBeenCalled();
    });

    it('reports the newest raw posting date', async () => {
      mockPost.mockResolvedValueOnce(
        response([
          job({ id: 1, date_posted: '2026-10-10' }),
          job({ id: 2, date_posted: '2026-10-13' }),
          job({ id: 3, job_title: null, date_posted: '2026-10-14' }),
        ]),
      );

      const page = await pageRemote(1);

      expect(page.listings).toHaveLength(2);
      expect(page.newestPostedAt?.toISOString()).toBe(
        '2026-10-14T00:00:00.000Z',
      );
    });
  });

  describe('credits', () => {
    it('pauses on a 402, sending nothing until the recheck', async () => {
      mockPost.mockRejectedValue(
        axiosError('Request failed with status code 402', {
          status: 402,
          data: { error: { code: 'E-020', title: 'Payment required' } },
        }),
      );

      const error = await searchRemote().catch((e: unknown) => e);
      const next = await searchRemote().catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('quota_exhausted');
      expect(next).toMatchObject({ kind: 'quota_exhausted', notSent: true });
      expect(mockPost).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining(
          'TheirStack: API credits used up: Payment required; searches paused until',
        ),
      );
      expect(provider.canSearch()).toBe(false);
      jest.setSystemTime(NOW + DEFAULT_QUOTA_RECHECK_MS);
      expect(provider.canSearch()).toBe(true);
    });

    it('returns the jobs of a truncated answer as an incomplete page, then pauses', async () => {
      mockPost.mockResolvedValueOnce(response(jobs(25), 4));

      const page = await searchRemote();

      expect(page.listings).toHaveLength(25);
      expect(page.hasMore).toBe(false);
      expect(page.incomplete).toBe(true);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('TheirStack: credits ran out; searches paused'),
      );
      expect(provider.canSearch()).toBe(false);
      jest.setSystemTime(NOW + DEFAULT_QUOTA_RECHECK_MS);
      expect(provider.canSearch()).toBe(true);
    });

    it('fails a truncated answer without jobs as quota_exhausted, then pauses', async () => {
      mockPost.mockResolvedValueOnce(response([], 25));

      const error = await searchRemote().catch((e: unknown) => e);

      expect(error).toBeInstanceOf(JobProviderError);
      expect(error).toMatchObject({
        kind: 'quota_exhausted',
        message: 'TheirStack allowance used up: credits ran out',
      });
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('TheirStack: credits ran out; searches paused'),
      );
      expect(provider.canSearch()).toBe(false);
      jest.setSystemTime(NOW + DEFAULT_QUOTA_RECHECK_MS);
      expect(provider.canSearch()).toBe(true);
    });

    it('is a complete page when no job was withheld', async () => {
      mockPost.mockResolvedValueOnce(response(jobs(3)));

      const page = await searchRemote();

      expect(page).not.toHaveProperty('incomplete');
      expect(provider.canSearch()).toBe(true);
    });
  });

  describe('throttles', () => {
    it('waits out a used-up per-second window and retries', async () => {
      mockPost
        .mockRejectedValueOnce(
          axiosError('Request failed with status code 429', {
            status: 429,
            headers: { ratelimit: rateLimit([0, 1], [8, 26], [48, 146]) },
          }),
        )
        .mockResolvedValueOnce({ data: SEARCH_REMOTE });

      const result = await settleWithTimers(searchRemote());

      expect(result).toMatchObject({ hasMore: false });
      expect(mockPost).toHaveBeenCalledTimes(2);
      expect(mockWarn).toHaveBeenCalledWith(
        'TheirStack /v1/jobs/search throttled (HTTP 429); waiting 1000ms and retrying',
      );
      expect(allLogs()).not.toContain(PK);
    });

    /** The remote search, given up at `deadline`. */
    const searchBy = (deadline: number) =>
      provider.searchPage(
        { query: 'frontend developer', filters: { remote: true } },
        { page: 1, deadline },
      );

    const perMinute = (seconds: number) =>
      axiosError('Request failed with status code 429', {
        status: 429,
        headers: { ratelimit: rateLimit([3, 1], [0, seconds]) },
      });

    it(`waits out a used-up per-minute window of up to ${THEIRSTACK_MAX_THROTTLE_WAIT_MS / 1000} s when the deadline allows`, async () => {
      expect(THEIRSTACK_MAX_THROTTLE_WAIT_MS).toBe(60_000);
      mockPost
        .mockRejectedValueOnce(perMinute(45))
        .mockResolvedValueOnce({ data: SEARCH_REMOTE });

      const result = await settleWithTimers(searchBy(NOW + 60_000));

      expect(result).toMatchObject({ hasMore: false });
      expect(mockPost).toHaveBeenCalledTimes(2);
      expect(mockWarn).toHaveBeenCalledWith(
        'TheirStack /v1/jobs/search throttled (HTTP 429); waiting 45000ms and retrying',
      );
    });

    it('fails a used-up per-minute window as rate_limited when the deadline is too close', async () => {
      mockPost.mockRejectedValueOnce(perMinute(45));

      const error = await settleWithTimers(searchBy(NOW + 30_000));

      expect((error as JobProviderError).kind).toBe('rate_limited');
      expect(mockPost).toHaveBeenCalledTimes(1);
      expect(provider.canSearch()).toBe(true);
    });

    it('fails a wait over a minute as rate_limited, without waiting', async () => {
      mockPost.mockRejectedValueOnce(perMinute(61));

      const error = await settleWithTimers(searchRemote());

      expect((error as JobProviderError).kind).toBe('rate_limited');
      expect(mockPost).toHaveBeenCalledTimes(1);
      expect(provider.canSearch()).toBe(true);
    });

    it('pauses quietly for a used-up daily window', async () => {
      mockPost.mockRejectedValueOnce(
        axiosError('Request failed with status code 429', {
          status: 429,
          headers: {
            ratelimit: rateLimit([3, 1], [9, 26], [49, 146], [0, 10946]),
          },
        }),
      );

      const error = await settleWithTimers(searchRemote());

      expect((error as JobProviderError).kind).toBe('quota_exhausted');
      expect(provider.canSearch()).toBe(false);
      jest.setSystemTime(NOW + 10946 * 1000);
      expect(provider.canSearch()).toBe(true);
      expect(allLogs()).not.toContain(PK);
    });
  });

  describe('theirStackWaitMs', () => {
    it('reads the longest reset among used-up RateLimit windows', () => {
      expect(
        theirStackWaitMs({ ratelimit: rateLimit([0, 1], [0, 26], [5, 900]) }),
      ).toBe(26000);
      expect(
        theirStackWaitMs({
          ratelimit: `"per-second"; r=0; t=0; pk="dXNlcjoxMjM0"`,
        }),
      ).toBe(1000);
    });

    it('falls back to the RateLimit-Remaining and RateLimit-Reset lists', () => {
      expect(
        theirStackWaitMs({
          'ratelimit-remaining': '3, 0, 49, 399',
          'ratelimit-reset': '1, 26, 146, 10946',
        }),
      ).toBe(26000);
      expect(
        theirStackWaitMs({
          ratelimit: rateLimit([3, 1], [9, 26]),
          'ratelimit-remaining': '3, 0',
          'ratelimit-reset': '1, 26',
        }),
      ).toBe(26000);
    });

    it('is undefined when no window is used up or nothing is said', () => {
      expect(
        theirStackWaitMs({
          ratelimit: rateLimit([3, 1], [9, 26]),
          'ratelimit-remaining': '3, 9',
          'ratelimit-reset': '1, 26',
        }),
      ).toBeUndefined();
      expect(theirStackWaitMs({})).toBeUndefined();
    });
  });

  describe('errors', () => {
    it.each([401, 403])(
      'fails a %i as not_configured, keeping the key out of the error',
      async (status) => {
        mockPost.mockRejectedValueOnce(
          axiosError('Request failed', {
            status,
            data: { detail: 'Invalid token' },
          }),
        );

        const error = await searchRemote().catch((e: unknown) => e);

        expect((error as JobProviderError).kind).toBe('not_configured');
        expect((error as Error).cause).toBeUndefined();
        expect(inspect(error, { depth: 20, showHidden: true })).not.toContain(
          KEY,
        );
        expect(allLogs()).not.toContain(KEY);
      },
    );

    it.each([400, 422])(
      'fails a %i as http without retrying or keeping the request',
      async (status) => {
        mockPost.mockRejectedValueOnce(
          axiosError('Request failed', {
            status,
            data: {
              request_id: null,
              error: { code: 'E-024', title: 'Missing mandatory filter' },
            },
          }),
        );

        const error = await searchRemote().catch((e: unknown) => e);

        expect(error).toMatchObject({ kind: 'http', status });
        expect(mockPost).toHaveBeenCalledTimes(1);
        expect(inspect(error, { depth: 20, showHidden: true })).not.toContain(
          KEY,
        );
      },
    );

    it('logs the reason a 4xx body gives, with the key blanked out', async () => {
      mockPost.mockRejectedValueOnce(
        axiosError('Request failed with status code 400', {
          status: 400,
          data: {
            error: {
              code: 'E-001',
              title: `Bad filter for token ${KEY}`,
            },
          },
        }),
      );

      const error = await searchRemote().catch((e: unknown) => e);

      expect(error).toMatchObject({ kind: 'http', status: 400 });
      expect(mockWarn).toHaveBeenCalledWith(
        'TheirStack /v1/jobs/search error: HTTP 400: Request failed with status code 400 (Bad filter for token [redacted])',
      );
      expect(allLogs()).not.toContain(KEY);
    });

    it('fails invalid_response, warning, when no job of a page can be read', async () => {
      mockPost.mockResolvedValueOnce(
        response([job({ job_title: '' }), job({ id: null })]),
      );

      const error = await searchRemote().catch((e: unknown) => e);

      expect(error).toMatchObject({
        kind: 'invalid_response',
        message: 'TheirStack: none of the 2 jobs of the page could be read',
      });
      expect(mockWarn).toHaveBeenCalledWith(
        'TheirStack: none of the 2 jobs of the page could be read',
      );
      expect(provider.canSearch()).toBe(true);
    });

    it('fails invalid_response when data is not an array', async () => {
      mockPost.mockResolvedValueOnce({ data: { metadata: {}, data: null } });

      const error = await searchRemote().catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('invalid_response');
    });
  });
});

describe('markdownToText', () => {
  it('drops heading, emphasis and code markers', () => {
    expect(
      markdownToText(
        '## About us\n\nWe use **React**, *TypeScript*, __Node__ and _Go_ with `pnpm`.',
      ),
    ).toBe('About us\n\nWe use React, TypeScript, Node and Go with pnpm.');
  });

  it('keeps the text of links and images', () => {
    expect(
      markdownToText(
        'Apply [here](https://example.com/apply) ![logo](https://example.com/l.png)',
      ),
    ).toBe('Apply here logo');
  });

  it('turns bullets into "- " lines and drops escapes and code fences', () => {
    expect(
      markdownToText(
        '* one\n+ two\n- three\n```js\nrun()\n```\n\\- 5\\+ years',
      ),
    ).toBe('- one\n- two\n- three\n\nrun()\n\n- 5+ years');
  });

  it('keeps underscores and asterisks that are not markers', () => {
    expect(markdownToText('snake_case_name and 2 * 3 * 4')).toBe(
      'snake_case_name and 2 * 3 * 4',
    );
  });

  it('trims line ends and keeps at most one blank line', () => {
    expect(markdownToText('a  \n  \n  \n\nb\r\nc\t')).toBe('a\n\nb\nc');
  });
});
