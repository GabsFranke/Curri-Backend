import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import { REGION_COUNTRY_CODES } from '../../countries/regions';
import {
  ASHBY_QUERY_LOG_TTL_MS,
  AshbyProvider,
  DEFAULT_ASHBY_FEED_TTL_MS,
} from './ashby.provider';
import { ashbySalary } from './ashby.mapping';
import { ATS_COMPANIES } from './ats-companies';
import type { BoardIndexSearchService } from '../../boards/board-index-search.service';

// Mock axios: the real Ashby API is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const mockWarn = jest.fn();
const mockDebug = jest.fn();
jest.mock('../../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: jest.fn(),
    error: jest.fn(),
    debug: mockDebug,
    verbose: jest.fn(),
  })),
}));

// Two boards instead of the real list (posthog without a name).
jest.mock('./ats-companies', () => ({
  ...jest.requireActual('./ats-companies'),
  ATS_COMPANIES: {
    greenhouse: [],
    lever: [],
    ashby: [{ slug: 'zapier', name: 'Zapier' }, { slug: 'posthog' }],
    smartrecruiters: [],
  },
}));

type Board = { jobs: Array<Record<string, unknown>> };

/** Real `GET /posting-api/job-board/{name}?includeCompensation=true` responses, trimmed. */
function fixture(name: string): Board {
  return JSON.parse(
    readFileSync(join(__dirname, '..', 'fixtures', `${name}.json`), 'utf8'),
  ) as Board;
}
const ZAPIER = fixture('ashby-zapier');
const POSTHOG = fixture('ashby-posthog');

const NAMER_SALARIED = 'cb1aec2c-05cd-4598-8117-bd1f7ed9a49f';
const EMEA = 'c0582311-18cb-4415-9c86-79014f1b74f6';
const US_OR_EU = '3c592b84-8b34-4ae4-ae23-cadce8f2212d';
const ON_SITE = '1464036f-94d5-4dbd-aef8-fe99246a26d4';

const T0 = new Date('2026-10-14T12:00:00.000Z').getTime();

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(status: number): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, headers: {}, data: 'Not Found' },
  });
}

/** A board index whose site is not warm: every search takes the live path. */
const COLD_INDEX = {
  searchPage: () => Promise.resolve(null),
} as unknown as BoardIndexSearchService;

describe('ashbySalary', () => {
  const salary = (interval: string, currencyCode: string | null = 'USD') => ({
    compensationType: 'Salary',
    interval,
    currencyCode,
    minValue: 100000,
    maxValue: 150000,
  });

  it('reads the yearly Salary summary component', () => {
    expect(
      ashbySalary({
        summaryComponents: [
          { compensationType: 'EquityCashValue', interval: '1 YEAR' },
          salary('1 YEAR', 'usd'),
        ],
      }),
    ).toEqual({ min: 100000, max: 150000, period: 'year', currency: 'USD' });
  });

  it('falls back to the first tier, and ignores other intervals', () => {
    expect(
      ashbySalary({
        summaryComponents: [],
        compensationTiers: [
          { components: [salary('1 YEAR', 'EUR')] },
          { components: [salary('1 YEAR', 'GBP')] },
        ],
      }),
    ).toMatchObject({ currency: 'EUR' });
    expect(ashbySalary({ summaryComponents: [salary('1 HOUR')] })).toEqual({});
  });

  it('is none without amounts or compensation', () => {
    expect(
      ashbySalary({
        summaryComponents: [
          { ...salary('1 YEAR'), minValue: null, maxValue: null },
        ],
      }),
    ).toEqual({});
    expect(ashbySalary(undefined)).toEqual({});
  });
});

describe('AshbyProvider', () => {
  let provider: AshbyProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;
  let boards: Record<string, unknown>;

  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
    originalEnv = { ...process.env };
    delete process.env.ASHBY_FEED_TTL_MS;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.ASHBY_MIN_INTERVAL_MS = '0';
    mockWarn.mockClear();
    mockDebug.mockClear();

    boards = {
      '/posting-api/job-board/zapier': ZAPIER,
      '/posting-api/job-board/posthog': POSTHOG,
    };
    mockGet = jest.fn((path: string) => {
      const board = boards[path];
      return board instanceof Error
        ? Promise.reject(board)
        : Promise.resolve({ data: board });
    });
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new AshbyProvider(COLD_INDEX);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  /** Every listed job of both boards, found by a word added to every title. */
  async function allListings() {
    const tagged = (board: Board): Board => ({
      jobs: board.jobs.map((job) => ({
        ...job,
        title: `${String(job.title)} zz`,
      })),
    });
    boards['/posting-api/job-board/zapier'] = tagged(ZAPIER);
    boards['/posting-api/job-board/posthog'] = tagged(POSTHOG);
    return provider.search({ query: 'zz' });
  }

  /** Searches one board made of `jobs` (the zapier key) for "zz", with a fresh cache. */
  async function searchJobs(jobs: Array<Record<string, unknown>>) {
    provider = new AshbyProvider(COLD_INDEX);
    boards['/posting-api/job-board/zapier'] = {
      jobs: jobs.map((job) => ({ ...job, title: `${String(job.title)} zz` })),
    };
    boards['/posting-api/job-board/posthog'] = { jobs: [] };
    return provider.search({ query: 'zz' });
  }

  describe('configuration', () => {
    it('warns at construction when ATS_COMPANIES.ashby lists no company', () => {
      const lists = ATS_COMPANIES as unknown as Record<string, unknown>;
      const listed = lists.ashby;
      lists.ashby = [];
      try {
        new AshbyProvider(COLD_INDEX);
      } finally {
        lists.ashby = listed;
      }

      expect(mockWarn).toHaveBeenCalledWith(
        'Ashby: ATS_COMPANIES.ashby lists no company; its searches find nothing',
      );
    });

    it('does not warn with companies listed', () => {
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('declares its source, terms, filters and query-log freshness', () => {
      expect(provider.source).toBe('ashby');
      expect(
        (provider as { attributionName?: string }).attributionName,
      ).toBeUndefined();
      expect(provider.syndicationAllowed).toBe(false);
      expect(provider.supportedSearchFilters).toEqual(['country', 'remote']);
      expect(provider.queryLogTtlMs).toBe(ASHBY_QUERY_LOG_TTL_MS);
      expect(ASHBY_QUERY_LOG_TTL_MS).toBe(60 * 60 * 1000);
    });

    it('calls the public posting API', () => {
      expect(axios.create).toHaveBeenCalledWith(
        expect.objectContaining({ baseURL: 'https://api.ashbyhq.com' }),
      );
    });

    it('has no single-job endpoint', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
    });

    it('answers from the board index once the site is warm, reading no board', async () => {
      const indexed = { listings: [], hasMore: true };
      const searchPage = jest.fn().mockResolvedValue(indexed);
      provider = new AshbyProvider({
        searchPage,
      } as unknown as BoardIndexSearchService);

      await expect(
        provider.searchPage({ query: 'engineer' }, { page: 2 }),
      ).resolves.toBe(indexed);
      expect(searchPage).toHaveBeenCalledWith(
        'ashby',
        { query: 'engineer' },
        { page: 2 },
      );
      expect(mockGet).not.toHaveBeenCalled();
      expect(provider.paging).toEqual({ pageSize: 60, maxPages: 3 });
    });
  });

  describe('board requests', () => {
    it('reads each board once, with compensation', async () => {
      await provider.search({ query: 'manager' });

      expect(mockGet).toHaveBeenCalledTimes(2);
      expect(mockGet).toHaveBeenCalledWith(
        '/posting-api/job-board/zapier',
        expect.objectContaining({ params: { includeCompensation: 'true' } }),
      );
    });

    it(`keeps boards ${DEFAULT_ASHBY_FEED_TTL_MS / 3_600_000} hours, or ASHBY_FEED_TTL_MS`, async () => {
      await provider.search({ query: 'manager' });
      await provider.search({ query: 'designer' });
      expect(mockGet).toHaveBeenCalledTimes(2);

      jest.setSystemTime(T0 + DEFAULT_ASHBY_FEED_TTL_MS + 1);
      await provider.search({ query: 'manager' });
      expect(mockGet).toHaveBeenCalledTimes(4);

      process.env.ASHBY_FEED_TTL_MS = '60000';
      provider = new AshbyProvider(COLD_INDEX);
      await provider.search({ query: 'manager' });
      jest.setSystemTime(T0 + DEFAULT_ASHBY_FEED_TTL_MS + 60_002);
      await provider.search({ query: 'manager' });
      expect(mockGet).toHaveBeenCalledTimes(8);
    });

    it('skips a board that answers 404 for a day, logging it', async () => {
      boards['/posting-api/job-board/posthog'] = axiosError(404);

      const found = await provider.search({ query: 'manager' });
      await provider.search({ query: 'manager' });

      expect(found.map((l) => l.id)).toEqual([NAMER_SALARIED]);
      expect(
        mockGet.mock.calls.filter(
          ([path]) => path === '/posting-api/job-board/posthog',
        ),
      ).toHaveLength(1);
      expect(mockWarn).toHaveBeenCalledWith(
        'Ashby: feed "posthog" not found (HTTP 404); skipped until 2026-10-15T12:00:00.000Z',
      );
      // The HTTP client leaves the expected 404 to the feed search.
      expect(mockWarn).toHaveBeenCalledTimes(1);
    });

    it('counts a board none of whose listed jobs can be read as failed', async () => {
      boards['/posting-api/job-board/zapier'] = {
        jobs: [
          { id: 'x', title: ' ' },
          { ...ZAPIER.jobs[0], isListed: false },
        ],
      };

      const found = await provider.search({ query: 'manager' });

      expect(found.map((l) => l.id)).toEqual([US_OR_EU]);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining(
          'Ashby: feed "zapier" failed to load (Ashby board "zapier": none of its 1 listed jobs could be read)',
        ),
      );
    });

    it('reads a board of unlisted jobs only as an empty board, not a failure', async () => {
      const found = await searchJobs([{ ...ZAPIER.jobs[0], isListed: false }]);

      expect(found).toEqual([]);
      expect(mockWarn).not.toHaveBeenCalledWith(
        expect.stringContaining('failed to load'),
      );
    });

    it('counts a board of unexpected shape as failed', async () => {
      boards['/posting-api/job-board/zapier'] = { apiVersion: '1' };

      const found = await provider.search({ query: 'manager' });

      expect(found.map((l) => l.id)).toEqual([US_OR_EU]);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining(
          'Ashby: feed "zapier" failed to load (Ashby board "zapier" returned unexpected response structure)',
        ),
      );
    });
  });

  describe('mapping', () => {
    it('maps a remote job with its address and location text, and its yearly salary', async () => {
      const job = (await allListings()).find((l) => l.id === NAMER_SALARIED);

      expect(job).toEqual({
        id: NAMER_SALARIED,
        title: 'Finance Manager, Marketing zz',
        company: 'Zapier',
        description: expect.stringMatching(/^AI AT ZAPIER\n\nAt Zapier/),
        url: 'https://jobs.ashbyhq.com/zapier/cb1aec2c-05cd-4598-8117-bd1f7ed9a49f',
        location: 'Remote: United States, NAMER',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['BM', 'CA', 'GL', 'PM', 'US'],
        country: undefined,
        employmentType: 'FULLTIME',
        salaryMin: 158300,
        salaryMax: 237500,
        salaryPeriod: 'year',
        salaryCurrency: 'USD',
        postedDate: new Date('2026-09-21T20:13:45.355+00:00'),
        source: 'ashby',
      });
    });

    it('reads a region from the location text when the address is empty', async () => {
      const job = (await allListings()).find((l) => l.id === EMEA);

      expect(job).toMatchObject({
        location: 'Remote: EMEA',
        remoteScope: 'restricted',
        locationRestrictions: [...REGION_COUNTRY_CODES.emea],
        salaryCurrency: 'EUR',
      });
    });

    it('resolves an address country of "US | EU"', async () => {
      const job = (await allListings()).find((l) => l.id === US_OR_EU);

      expect(job).toMatchObject({
        company: 'posthog',
        location: 'Remote: US, EU',
        remoteScope: 'restricted',
      });
      expect(job?.locationRestrictions).toEqual(
        expect.arrayContaining(['US', 'DE', 'FR', 'PL']),
      );
      expect(job?.locationRestrictions).toHaveLength(28);
    });

    it('maps an on-site job as in its address country', async () => {
      const job = (await allListings()).find((l) => l.id === ON_SITE);

      expect(job).toMatchObject({
        location: 'San Francisco, CA',
        isRemote: false,
        country: 'US',
      });
      expect(job?.remoteScope).toBeUndefined();
    });

    it('decides remote by workplaceType, never by isRemote', async () => {
      const [hybrid] = await searchJobs([
        { ...ZAPIER.jobs[0], workplaceType: 'Hybrid', isRemote: true },
      ]);
      const [remote] = await searchJobs([
        { ...POSTHOG.jobs[1], workplaceType: 'Remote', isRemote: false },
      ]);

      expect(hybrid).toMatchObject({ isRemote: false, country: 'US' });
      expect(remote).toMatchObject({ isRemote: true });
    });

    it('leaves out unlisted jobs', async () => {
      expect(
        await searchJobs([{ ...ZAPIER.jobs[0], isListed: false }]),
      ).toEqual([]);
    });

    it('maps the employment types', async () => {
      const types = await searchJobs(
        ['PartTime', 'Contract', 'Intern', 'Temporary', 'Volunteer'].map(
          (employmentType) => ({
            ...ZAPIER.jobs[0],
            id: employmentType,
            employmentType,
          }),
        ),
      );

      expect(
        Object.fromEntries(types.map((l) => [l.id, l.employmentType])),
      ).toEqual({
        PartTime: 'PARTTIME',
        Contract: 'CONTRACTOR',
        Intern: 'INTERN',
        Temporary: 'CONTRACTOR',
        Volunteer: undefined,
      });
    });

    it('reads the HTML description when the plain text is empty', async () => {
      const [job] = await searchJobs([
        { ...ZAPIER.jobs[0], descriptionPlain: '' },
      ]);

      expect(job.description).toMatch(/^AI at Zapier\n\nAt Zapier, we build/);
    });

    it('skips jobs without an id, a title or a usable URL', async () => {
      boards['/posting-api/job-board/zapier'] = {
        jobs: [
          { ...ZAPIER.jobs[0], id: null },
          { ...ZAPIER.jobs[0], title: '' },
          { ...ZAPIER.jobs[0], jobUrl: 'ftp://jobs.example/1' },
          42,
        ],
      };

      expect(await provider.search({ query: 'finance' })).toEqual([]);
    });
  });

  describe('search', () => {
    it('keeps matching titles with the country and remote filters', async () => {
      const ids = async (filters: Record<string, unknown>) =>
        (await provider.search({ query: 'manager', filters })).map((l) => l.id);

      expect(await ids({})).toEqual([US_OR_EU, NAMER_SALARIED]);
      expect(await ids({ country: 'DE' })).toEqual([US_OR_EU]);
      expect(await ids({ country: 'AR' })).toEqual([]);
      expect(
        (
          await provider.search({
            query: 'engineer',
            filters: { remote: true },
          })
        ).map((l) => l.id),
      ).toEqual([US_OR_EU]);
    });
  });
});
