import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import { inspect } from 'util';
import {
  REED_DETAIL_CONCURRENCY,
  REED_PAGING,
  ReedProvider,
  reedDate,
  reedIsRemote,
} from './reed.provider';
import { FEED_WAIT_MARGIN_MS } from './feed-cache';
import { JobProviderError } from '../errors/job-errors';
import { JobListing } from '../../types/job.types';

// Mock axios: Reed is never called.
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

const KEY = 'test-reed-key-0123456789';
const BASIC = Buffer.from(`${KEY}:`).toString('base64');
const NOW = Date.parse('2026-10-15T12:00:00Z');
const SEARCH_PATH = '/api/1.0/search';

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8'),
  ) as T;
}

type SearchAnswer = {
  results: Array<Record<string, unknown>>;
  ambiguousLocations: unknown[];
  totalResults: number;
};

/**
 * Real answers (2026-10-15): six results of the UK-wide "software
 * engineer" search, and the details of four of them plus the blank job
 * Reed answers for an unknown id.
 */
const SEARCH = fixture<SearchAnswer>('reed-search-swe');
const DETAILS =
  fixture<Record<string, Record<string, unknown>>>('reed-details');

/** Results by job id: GBP per annum, GBP per hour, USD, #LI-Remote, "Fully Remote", no salary. */
const KINGDOM = '57421313';
const MATCHTECH_LUTON = '57321518';
const HARNHAM_USD = '57431358';
const SPECSAVERS = '57430014';
const REED_EXETER = '57388209';
const MATCHTECH_COWES = '57353761';

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(status: number, data: unknown = ''): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    // An AxiosError carries the request, its Authorization header included.
    config: { headers: { Authorization: `Basic ${BASIC}` } },
    response: { status, data, headers: {} },
  });
}

/** Settles a promise while fake timers drive retries and deadlines. */
async function settleWithTimers<T>(promise: Promise<T>): Promise<T | Error> {
  const settled = promise.catch((error: Error) => error);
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

describe('reedDate', () => {
  it('reads dd/mm/yyyy as midnight UTC', () => {
    expect(reedDate('23/10/2026')?.toISOString()).toBe(
      '2026-10-23T00:00:00.000Z',
    );
    expect(reedDate(' 05/10/2026 ')?.toISOString()).toBe(
      '2026-10-05T00:00:00.000Z',
    );
  });

  it('is undefined for another format or an impossible day', () => {
    expect(reedDate('2026-10-23')).toBeUndefined();
    expect(reedDate('31/02/2026')).toBeUndefined();
    expect(reedDate('10/23/2026')).toBeUndefined();
    expect(reedDate(null)).toBeUndefined();
  });
});

describe('reedIsRemote', () => {
  it('reads "remote" in the title or location, unless hybrid', () => {
    expect(reedIsRemote('Remote Software Engineer', 'London', '')).toBe(true);
    expect(reedIsRemote('Software Engineer', 'Remote', '')).toBe(true);
    expect(reedIsRemote('Software Engineer (Hybrid/Remote)', 'Leeds', '')).toBe(
      false,
    );
    expect(reedIsRemote('Remoteness Analyst', 'Leeds', '')).toBe(false);
  });

  it('reads "#LI-Remote" or "fully remote" in the description', () => {
    expect(reedIsRemote('Principal Engineer', 'Whiteley', '#LI-Remote')).toBe(
      true,
    );
    expect(
      reedIsRemote('Developer', 'Exeter', 'Location: Fully Remote (UK)'),
    ).toBe(true);
    expect(reedIsRemote('Developer', 'Exeter', 'a fully-remote team')).toBe(
      true,
    );
  });

  it('does not read "not fully remote" or "isn\'t fully remote" as remote', () => {
    expect(
      reedIsRemote('Developer', 'Exeter', 'This role is not fully remote.'),
    ).toBe(false);
    expect(
      reedIsRemote('Developer', 'Exeter', "The role isn't fully remote."),
    ).toBe(false);
    expect(
      reedIsRemote('Developer', 'Exeter', 'The role isn’t fully-remote.'),
    ).toBe(false);
    expect(
      reedIsRemote(
        'Developer',
        'Exeter',
        'Not fully remote: our other team is fully remote.',
      ),
    ).toBe(true);
  });

  it('does not read "Remote Sensing" in a title as remote', () => {
    expect(reedIsRemote('Remote Sensing Scientist', 'Farnborough', '')).toBe(
      false,
    );
    expect(reedIsRemote('Remote-Sensing Analyst', 'Leeds', '')).toBe(false);
    expect(
      reedIsRemote('Remote Sensing Scientist (Remote)', 'Farnborough', ''),
    ).toBe(true);
  });

  it('does not read the remote days of a hybrid job as remote', () => {
    expect(
      reedIsRemote(
        'C# Software Engineer',
        'Luton',
        'x4 days onsite in Luton (1 day remote). Hybrid working arrangement. #LI-Hybrid',
      ),
    ).toBe(false);
  });
});

describe('ReedProvider', () => {
  let provider: ReedProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;
  /** Answers by path: a body, or an error to reject with. */
  let answers: Record<string, unknown>;

  /** The detail path of job `id`. */
  const detailPath = (id: string) => `/api/1.0/jobs/${id}`;

  /** The paths of the detail requests made so far. */
  const detailRequests = () =>
    mockGet.mock.calls
      .map(([path]) => path as string)
      .filter((path) => path !== SEARCH_PATH);

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.REED_API_KEY = KEY;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.REED_MIN_INTERVAL_MS = '0';
    // The saved search has a job posted 37 days before NOW; results past
    // the max posting age have their own tests.
    process.env.JOBS_MAX_POSTING_AGE_DAYS = '60';
    jest.useFakeTimers({ now: NOW });
    mockWarn.mockClear();
    mockLog.mockClear();
    mockDebug.mockClear();

    answers = {
      [SEARCH_PATH]: SEARCH,
      [detailPath(KINGDOM)]: axiosError(500, {
        message: 'An error has occurred.',
      }),
      [detailPath(MATCHTECH_LUTON)]: DETAILS[MATCHTECH_LUTON],
      [detailPath(HARNHAM_USD)]: DETAILS[HARNHAM_USD],
      [detailPath(SPECSAVERS)]: DETAILS[SPECSAVERS],
      [detailPath(REED_EXETER)]: DETAILS[REED_EXETER],
      [detailPath(MATCHTECH_COWES)]: DETAILS.blank,
    };
    mockGet = jest.fn((path: string) => {
      const answer = answers[path];
      if (answer === undefined) {
        return Promise.reject(new Error(`unexpected request ${path}`));
      }
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve({ data: answer });
    });
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new ReedProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  const searchGb = (page = 1, deadline?: number) =>
    provider.searchPage(
      { query: 'software engineer', filters: { country: 'GB' } },
      deadline === undefined ? { page } : { page, deadline },
    );

  /** The listing of job `id` in `listings`. */
  const byId = (listings: JobListing[], id: string) =>
    listings.find((listing) => listing.id === id) as JobListing;

  describe('configuration', () => {
    it('credits Reed, stays off the public board and is not syndicated', () => {
      expect(provider.source).toBe('reed');
      expect(provider.attributionName).toBe('Reed');
      expect(provider.publicBoard).toBe(false);
      expect(provider.syndicationAllowed).toBe(false);
    });

    it('supports only the country search filter', () => {
      expect(provider.supportedSearchFilters).toEqual(['country']);
    });

    it('pages 25 jobs at a time, at most 3 pages', () => {
      expect(provider.paging).toBe(REED_PAGING);
      expect(REED_PAGING).toEqual({ pageSize: 25, maxPages: 3 });
    });

    it('calls www.reed.co.uk with a descriptive User-Agent and a 15 s timeout', () => {
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://www.reed.co.uk',
        timeout: 15000,
        headers: {
          'User-Agent': expect.stringContaining('Curri'),
          Accept: 'application/json',
        },
      });
    });

    it('has no single-job lookup', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
    });

    it('fails as not_configured, sending nothing, without REED_API_KEY', async () => {
      delete process.env.REED_API_KEY;
      const unconfigured = new ReedProvider();

      const error = await unconfigured
        .search({ query: 'software engineer', filters: { country: 'GB' } })
        .catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('not_configured');
      expect(mockGet).not.toHaveBeenCalled();
      expect(mockWarn).toHaveBeenCalledWith(
        'REED_API_KEY is not set: Reed calls are disabled',
      );
    });
  });

  describe('which searches are made', () => {
    it('searches only with the United Kingdom as Location', () => {
      expect(
        provider.canSearch({ query: 'nurse', filters: { country: 'GB' } }),
      ).toBe(true);
      expect(
        provider.canSearch({ query: 'nurse', filters: { country: 'AR' } }),
      ).toBe(false);
      expect(
        provider.canSearch({ query: 'nurse', filters: { remote: true } }),
      ).toBe(false);
      expect(provider.canSearch({ query: 'nurse' })).toBe(false);
    });

    it('answers another Location with nothing, sending nothing', async () => {
      await expect(
        provider.searchPage(
          { query: 'software engineer', filters: { country: 'AR' } },
          { page: 1 },
        ),
      ).resolves.toEqual({ listings: [], hasMore: false });
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  describe('search request', () => {
    it('GETs the keywords UK-wide, 25 results of the page, with the key as Basic auth', async () => {
      answers[SEARCH_PATH] = { ...SEARCH, results: [] };

      await searchGb(1);
      await searchGb(3);

      expect(mockGet).toHaveBeenNthCalledWith(1, SEARCH_PATH, {
        params: {
          keywords: 'software engineer',
          resultsToTake: '25',
          resultsToSkip: '0',
        },
        signal: undefined,
        headers: { Authorization: `Basic ${BASIC}` },
      });
      expect(mockGet.mock.calls[1][1]).toMatchObject({
        params: { resultsToSkip: '50' },
      });
    });

    it('asks for each job detail once, with the same credentials', async () => {
      await settleWithTimers(searchGb());
      await settleWithTimers(searchGb());

      expect(detailRequests().sort()).toEqual(
        [
          KINGDOM,
          MATCHTECH_LUTON,
          HARNHAM_USD,
          SPECSAVERS,
          REED_EXETER,
          MATCHTECH_COWES,
        ]
          .map(detailPath)
          // The failed detail is retried once by the HTTP client.
          .concat(detailPath(KINGDOM))
          .sort(),
      );
      expect(mockGet).toHaveBeenCalledWith(detailPath(SPECSAVERS), {
        params: {},
        signal: undefined,
        headers: { Authorization: `Basic ${BASIC}` },
      });
    });

    it(`waits for at most ${REED_DETAIL_CONCURRENCY} details at once`, async () => {
      const pending: Array<() => void> = [];
      mockGet.mockImplementation((path: string) =>
        path === SEARCH_PATH
          ? Promise.resolve({ data: SEARCH })
          : new Promise((resolve) => {
              pending.push(() =>
                resolve({
                  data: {
                    ...DETAILS[SPECSAVERS],
                    jobId: Number(path.slice(-8)),
                  },
                }),
              );
            }),
      );

      const page = searchGb();
      await jest.advanceTimersByTimeAsync(10);
      expect(detailRequests()).toHaveLength(REED_DETAIL_CONCURRENCY);

      pending.shift()?.();
      await jest.advanceTimersByTimeAsync(10);
      expect(detailRequests()).toHaveLength(REED_DETAIL_CONCURRENCY + 1);

      while (pending.length > 0) {
        pending.shift()?.();
        await jest.advanceTimersByTimeAsync(10);
      }
      await expect(page).resolves.toMatchObject({ hasMore: true });
      expect(detailRequests()).toHaveLength(6);
    });

    it('never logs the key, plain or encoded', async () => {
      await settleWithTimers(searchGb());

      expect(allLogs()).not.toContain(KEY);
      expect(allLogs()).not.toContain(BASIC);
    });
  });

  describe('mapping the saved real responses', () => {
    let listings: JobListing[];
    let incomplete: boolean | undefined;

    beforeEach(async () => {
      const page = await settleWithTimers(searchGb());
      ({ listings, incomplete } = page as {
        listings: JobListing[];
        incomplete?: boolean;
      });
    });

    it('keeps every result, in order', () => {
      expect(listings.map((listing) => listing.id)).toEqual([
        KINGDOM,
        MATCHTECH_LUTON,
        HARNHAM_USD,
        SPECSAVERS,
        REED_EXETER,
        MATCHTECH_COWES,
      ]);
    });

    it('completes a job from its detail: full text, town, salary with its period', () => {
      const luton = byId(listings, MATCHTECH_LUTON);

      expect(luton).toMatchObject({
        title: 'C# Software Engineer',
        company: 'Matchtech',
        url: 'https://www.reed.co.uk/jobs/c-software-engineer/57321518',
        location: 'Luton',
        country: 'GB',
        isRemote: false,
        employmentType: 'CONTRACTOR',
        salaryMin: 78 * 2080,
        salaryMax: 78 * 2080,
        salaryPeriod: 'hour',
        salaryCurrency: 'GBP',
        source: 'reed',
      });
      expect(luton).not.toHaveProperty('descriptionComplete');
      expect(luton.description).toMatch(
        /^C# Software Engineer\n\n£78ph, UMB, inside IR35\nInitial 12-month contract/,
      );
      expect(luton.description).toContain('- Knowledge of C++ development');
      expect(luton.postedDate.toISOString()).toBe('2026-09-08T00:00:00.000Z');
      expect(luton.expiresAt?.toISOString()).toBe('2026-10-20T00:00:00.000Z');
    });

    it('takes a USD salary as posted, never the yearly fields converted to pounds', () => {
      expect(byId(listings, HARNHAM_USD)).toMatchObject({
        company: 'Harnham - Data & Analytics Recruitment',
        location: 'USA',
        country: 'US',
        isRemote: false,
        employmentType: 'FULLTIME',
        salaryMin: 200000,
        salaryMax: 225000,
        salaryPeriod: 'year',
        salaryCurrency: 'USD',
      });
    });

    it('reads "#LI-Remote" as remote, restricted to the United Kingdom', () => {
      const specsavers = byId(listings, SPECSAVERS);

      expect(specsavers).toMatchObject({
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['GB'],
        location: 'Remote: United Kingdom',
        salaryMin: 100000,
        salaryPeriod: 'year',
      });
      expect(specsavers.country).toBeUndefined();
    });

    it('reads "Fully Remote" as remote despite a hybrid benefit line', () => {
      expect(byId(listings, REED_EXETER)).toMatchObject({
        isRemote: true,
        locationRestrictions: ['GB'],
        salaryMin: 50000,
        salaryMax: 55000,
      });
    });

    it('keeps the snippet of a blank detail, entities decoded, without a salary', () => {
      const cowes = byId(listings, MATCHTECH_COWES);

      expect(cowes).toMatchObject({
        company: 'Matchtech',
        location: 'Cowes',
        descriptionComplete: false,
        isRemote: false,
      });
      expect(cowes.description).toContain('oil & gas');
      expect(cowes.description).not.toContain('&amp;');
      expect(cowes.salaryMin).toBeUndefined();
      expect(cowes.salaryPeriod).toBeUndefined();
      // A hidden salary has no currency: a UK job all the same.
      expect(cowes.country).toBe('GB');
      // The search result's dates, "16/09/2026" and "28/10/2026".
      expect(cowes.postedDate.toISOString()).toBe('2026-09-16T00:00:00.000Z');
      expect(cowes.expiresAt?.toISOString()).toBe('2026-10-28T00:00:00.000Z');
    });

    it('keeps the snippet of a failed detail and marks the page incomplete', () => {
      const kingdom = byId(listings, KINGDOM);

      expect(kingdom).toMatchObject({
        location: 'PO61RT',
        country: 'GB',
        descriptionComplete: false,
      });
      expect(kingdom.description).toMatch(/^Are you an experienced/);
      expect(kingdom.salaryMin).toBeUndefined();
      expect(kingdom.salaryCurrency).toBeUndefined();
      expect(kingdom.postedDate.toISOString()).toBe('2026-10-05T00:00:00.000Z');
      expect(incomplete).toBe(true);
    });

    it('warns once for the page, logging each failed or blank detail at debug', () => {
      expect(
        mockWarn.mock.calls.filter(([line]) =>
          (line as string).startsWith('Reed: '),
        ),
      ).toEqual([
        ['Reed: 1 of 6 job details failed to load; their snippets are kept'],
      ]);
      expect(mockDebug).toHaveBeenCalledWith(
        expect.stringContaining(`Reed: job ${KINGDOM} detail failed to load`),
      );
      expect(mockDebug).toHaveBeenCalledWith(
        expect.stringContaining(`Reed: job ${MATCHTECH_COWES} not found`),
      );
    });
  });

  describe('country', () => {
    /**
     * The listing of one result with `overrides`: the "Cowes" one, whose
     * detail is blank, so only its search fields count.
     */
    const listingOf = async (overrides: Record<string, unknown>) => {
      const cowes = SEARCH.results.find(
        (result) => String(result.jobId) === MATCHTECH_COWES,
      );
      answers[SEARCH_PATH] = {
        ...SEARCH,
        results: [{ ...cowes, ...overrides }],
      };
      return (await searchGb()).listings[0];
    };

    it('is the United Kingdom for a hidden salary (no currency)', async () => {
      await expect(listingOf({ currency: null })).resolves.toMatchObject({
        country: 'GB',
      });
    });

    it('is the country the location names, whatever the currency', async () => {
      await expect(
        listingOf({ locationName: 'Ireland', currency: 'GBP' }),
      ).resolves.toMatchObject({ country: 'IE' });
    });

    it('is none for another currency in a place that names no country', async () => {
      const listing = await listingOf({
        locationName: 'Amsterdam',
        currency: 'EUR',
      });

      expect(listing.country).toBeUndefined();
    });

    it('restricts a remote job with a hidden salary to the United Kingdom', async () => {
      await expect(
        listingOf({ jobTitle: 'Remote Engineer', currency: null }),
      ).resolves.toMatchObject({
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['GB'],
        location: 'Remote: United Kingdom',
      });
    });

    it('leaves the reach of a remote job unknown without a country', async () => {
      const listing = await listingOf({
        jobTitle: 'Remote Engineer',
        locationName: 'Amsterdam',
        currency: 'EUR',
      });

      expect(listing).toMatchObject({
        isRemote: true,
        remoteScope: 'unknown',
        locationRestrictions: [],
        location: 'Remote',
      });
      expect(listing.country).toBeUndefined();
    });
  });

  describe('incomplete pages', () => {
    /** The search answering only the given results. */
    const only = (...ids: string[]) => ({
      ...SEARCH,
      results: SEARCH.results.filter((result) =>
        ids.includes(String(result.jobId)),
      ),
    });

    it('is complete when every detail loaded or is blank', async () => {
      answers[SEARCH_PATH] = only(SPECSAVERS, MATCHTECH_COWES);

      const page = await searchGb();

      expect(page.listings).toHaveLength(2);
      expect(page).not.toHaveProperty('incomplete');
      expect(page.newestPostedAt?.toISOString()).toBe(
        '2026-10-07T00:00:00.000Z',
      );
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('keeps the snippet of a detail late for the deadline, which keeps loading', async () => {
      answers[SEARCH_PATH] = only(SPECSAVERS, REED_EXETER);
      let release: (() => void) | undefined;
      const answer = mockGet.getMockImplementation() as (
        path: string,
      ) => Promise<unknown>;
      mockGet.mockImplementation((path: string) =>
        path === detailPath(REED_EXETER)
          ? new Promise((resolve) => {
              release = () => resolve({ data: DETAILS[REED_EXETER] });
            })
          : answer(path),
      );

      const page = (await settleWithTimers(searchGb(1, NOW + 5000))) as Awaited<
        ReturnType<typeof searchGb>
      >;

      expect(page.incomplete).toBe(true);
      expect(byId(page.listings, REED_EXETER)).toMatchObject({
        descriptionComplete: false,
      });
      expect(byId(page.listings, SPECSAVERS)).not.toHaveProperty(
        'descriptionComplete',
      );

      release?.();
      const next = await searchGb();
      expect(next).not.toHaveProperty('incomplete');
      expect(detailRequests()).toHaveLength(2);
    });

    it('leaves out a result past the max posting age, asking no detail for it, and the page stays complete', async () => {
      // The default 30 days: Luton was posted on 08/09/2026, 37 days ago.
      delete process.env.JOBS_MAX_POSTING_AGE_DAYS;
      const fresh = new ReedProvider();
      answers[SEARCH_PATH] = only(MATCHTECH_LUTON, SPECSAVERS);

      const page = await fresh.searchPage(
        { query: 'software engineer', filters: { country: 'GB' } },
        { page: 1 },
      );

      expect(detailRequests()).toEqual([detailPath(SPECSAVERS)]);
      expect(page).not.toHaveProperty('incomplete');
      expect(page.listings.map((listing) => listing.id)).toEqual([SPECSAVERS]);
      expect(byId(page.listings, SPECSAVERS)).not.toHaveProperty(
        'descriptionComplete',
      );
    });

    it('answers a page of old results only with no listing and its raw newest date, so the search pages no further', async () => {
      delete process.env.JOBS_MAX_POSTING_AGE_DAYS;
      const fresh = new ReedProvider();
      answers[SEARCH_PATH] = only(MATCHTECH_LUTON);

      const page = await fresh.searchPage(
        { query: 'software engineer', filters: { country: 'GB' } },
        { page: 1 },
      );

      expect(detailRequests()).toEqual([]);
      expect(page.listings).toEqual([]);
      expect(page.newestPostedAt?.toISOString()).toBe(
        '2026-09-08T00:00:00.000Z',
      );
      expect(page).not.toHaveProperty('incomplete');
    });

    it('returns an undated result, with its detail', async () => {
      delete process.env.JOBS_MAX_POSTING_AGE_DAYS;
      const fresh = new ReedProvider();
      const luton = only(MATCHTECH_LUTON);
      answers[SEARCH_PATH] = {
        ...luton,
        results: luton.results.map((result) => ({ ...result, date: '' })),
      };

      const page = await fresh.searchPage(
        { query: 'software engineer', filters: { country: 'GB' } },
        { page: 1 },
      );

      expect(detailRequests()).toEqual([detailPath(MATCHTECH_LUTON)]);
      expect(page.listings.map((listing) => listing.id)).toEqual([
        MATCHTECH_LUTON,
      ]);
      expect(page).not.toHaveProperty('newestPostedAt');
    });

    it('reads the max posting age from JOBS_MAX_POSTING_AGE_DAYS', async () => {
      // Specsavers was posted 8 days ago, Exeter 21 days ago.
      process.env.JOBS_MAX_POSTING_AGE_DAYS = '10';
      const strict = new ReedProvider();
      answers[SEARCH_PATH] = only(SPECSAVERS, REED_EXETER);

      const page = await strict.searchPage(
        { query: 'software engineer', filters: { country: 'GB' } },
        { page: 1 },
      );

      expect(detailRequests()).toEqual([detailPath(SPECSAVERS)]);
      expect(page.listings.map((listing) => listing.id)).toEqual([SPECSAVERS]);
    });

    it('starts no detail once the deadline is within its margin, keeping every snippet', async () => {
      const page = await searchGb(1, NOW + FEED_WAIT_MARGIN_MS / 2);
      await jest.advanceTimersByTimeAsync(0);

      expect(detailRequests()).toEqual([]);
      expect(page.incomplete).toBe(true);
      expect(page.listings).toHaveLength(6);
      expect(
        page.listings.every((listing) => listing.descriptionComplete === false),
      ).toBe(true);
    });

    it('still answers from memory the details it already holds once the deadline is within its margin', async () => {
      answers[SEARCH_PATH] = only(SPECSAVERS, REED_EXETER, MATCHTECH_COWES);
      await searchGb(1);
      mockGet.mockClear();

      const page = await searchGb(1, NOW + FEED_WAIT_MARGIN_MS / 2);

      expect(detailRequests()).toEqual([]);
      expect(page.incomplete).toBeFalsy();
      expect(byId(page.listings, SPECSAVERS).descriptionComplete).not.toBe(
        false,
      );
      expect(byId(page.listings, REED_EXETER).descriptionComplete).not.toBe(
        false,
      );
      // The blank job's remembered "not found" keeps its snippet.
      expect(byId(page.listings, MATCHTECH_COWES).descriptionComplete).toBe(
        false,
      );
    });

    it('starts no further detail once the deadline comes while details load', async () => {
      const pending: Array<() => void> = [];
      mockGet.mockImplementation((path: string) =>
        path === SEARCH_PATH
          ? Promise.resolve({ data: SEARCH })
          : new Promise((resolve) => {
              pending.push(() => resolve({ data: DETAILS.blank }));
            }),
      );

      const page = searchGb(1, NOW + 5000);
      await jest.advanceTimersByTimeAsync(10);
      expect(detailRequests()).toHaveLength(REED_DETAIL_CONCURRENCY);
      await jest.advanceTimersByTimeAsync(5000 - FEED_WAIT_MARGIN_MS);

      await expect(page).resolves.toMatchObject({ incomplete: true });
      expect(detailRequests()).toHaveLength(REED_DETAIL_CONCURRENCY);
      pending.forEach((resolve) => resolve());
    });
  });

  describe('paging', () => {
    it('has more while totalResults goes past the page', async () => {
      answers[SEARCH_PATH] = { ...SEARCH, results: [], totalResults: 60 };

      await expect(searchGb(2)).resolves.toMatchObject({ hasMore: true });
      await expect(searchGb(3)).resolves.toMatchObject({ hasMore: false });
    });

    it('never goes past page 3', async () => {
      await expect(searchGb(4)).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  describe('errors', () => {
    it('fails a 401 as not_configured, keeping the key out of errors and logs', async () => {
      answers[SEARCH_PATH] = axiosError(401);

      const error = await searchGb().catch((e: unknown) => e);

      expect(error).toMatchObject({ kind: 'not_configured', status: 401 });
      expect((error as Error).cause).toBeUndefined();
      expect(mockWarn).toHaveBeenCalledWith(
        'Reed API /api/1.0/search refused the request (HTTP 401): no reason given',
      );
      const dump = inspect(error, { depth: 20, showHidden: true });
      expect(dump).not.toContain(KEY);
      expect(dump).not.toContain(BASIC);
      expect(allLogs()).not.toContain(BASIC);
    });

    it('fails a 500 as http after one retry', async () => {
      answers[SEARCH_PATH] = axiosError(500, {
        message: 'An error has occurred.',
      });

      const error = await settleWithTimers(searchGb());

      expect(error).toMatchObject({ kind: 'http', status: 500 });
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('fails invalid_response, warning, when no result can be read', async () => {
      answers[SEARCH_PATH] = {
        ...SEARCH,
        results: [{ jobId: 0 }, { ...SEARCH.results[0], jobUrl: 'ftp://x' }],
      };

      const error = await searchGb().catch((e: unknown) => e);

      expect(error).toMatchObject({
        kind: 'invalid_response',
        message: 'Reed: none of the 2 jobs of the page could be read',
      });
      expect(mockWarn).toHaveBeenCalledWith(
        'Reed: none of the 2 jobs of the page could be read',
      );
      expect(detailRequests()).toEqual([]);
    });

    it('fails invalid_response when results is not an array', async () => {
      answers[SEARCH_PATH] = { jobs: [] };

      const error = await searchGb().catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('invalid_response');
      expect(mockWarn).toHaveBeenCalledWith(
        'Reed returned unexpected response structure',
      );
    });

    it('reads a detail without a job id as a failed detail', async () => {
      answers[SEARCH_PATH] = {
        ...SEARCH,
        results: SEARCH.results.filter(
          (result) => String(result.jobId) === SPECSAVERS,
        ),
      };
      answers[detailPath(SPECSAVERS)] = { jobDescription: '<p>text</p>' };

      const page = await searchGb();

      expect(page.incomplete).toBe(true);
      expect(page.listings[0].descriptionComplete).toBe(false);
      expect(mockWarn).toHaveBeenCalledWith(
        'Reed: 1 of 1 job details failed to load; their snippets are kept',
      );
    });
  });
});
