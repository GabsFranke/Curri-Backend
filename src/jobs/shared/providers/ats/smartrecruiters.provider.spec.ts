import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  DEFAULT_SMARTRECRUITERS_FEED_TTL_MS,
  SMARTRECRUITERS_DETAIL_TTL_MS,
  SMARTRECRUITERS_QUERY_LOG_TTL_MS,
  SmartRecruitersProvider,
} from './smartrecruiters.provider';
import { smartRecruitersDetailText } from './smartrecruiters.mapping';
import { ATS_COMPANIES } from './ats-companies';
import { JobProviderError } from '../../errors/job-errors';
import type { BoardIndexSearchService } from '../../boards/board-index-search.service';

// Mock axios: the real SmartRecruiters API is never called.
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

// Two companies instead of the real list.
jest.mock('./ats-companies', () => ({
  ...jest.requireActual('./ats-companies'),
  ATS_COMPANIES: {
    greenhouse: [],
    lever: [],
    ashby: [],
    smartrecruiters: [
      { slug: 'ServiceNow', name: 'ServiceNow' },
      { slug: 'Canva' },
    ],
  },
}));

type Page = {
  offset: number;
  limit: number;
  totalFound: number;
  content: Array<Record<string, unknown>>;
};

/** Real responses, trimmed: a remote postings page and one posting's detail. */
function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(join(__dirname, '..', 'fixtures', `${name}.json`), 'utf8'),
  ) as T;
}
const REMOTE_PAGE = fixture<Page>('smartrecruiters-servicenow-remote');
const DETAIL = fixture<Record<string, unknown>>(
  'smartrecruiters-servicenow-posting',
);

const US_DIRECTOR = '744000155611259';
const GB_SALES = '744000154130754';
const ES_ARCHITECT = '744000151395449';
const POSTINGS = '/v1/companies/ServiceNow/postings';
const CANVA = '/v1/companies/Canva/postings';

const T0 = new Date('2026-10-14T12:00:00.000Z').getTime();

const EMPTY_PAGE: Page = { offset: 0, limit: 100, totalFound: 0, content: [] };

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(status: number): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: {
      status,
      headers: {},
      data: { httpCode: status, code: 'RESOURCE_NOT_FOUND' },
    },
  });
}

/** The detail of posting `id`: the fixture's, with its own page URL. */
function detailOf(id: string): Record<string, unknown> {
  return {
    ...DETAIL,
    id,
    postingUrl: `https://jobs.smartrecruiters.com/ServiceNow/${id}-posting`,
  };
}

/** A board index whose site is not warm: every search takes the live path. */
const COLD_INDEX = {
  searchPage: () => Promise.resolve(null),
} as unknown as BoardIndexSearchService;

describe('smartRecruitersDetailText', () => {
  it('joins the job description, qualifications and additional information', () => {
    const text = smartRecruitersDetailText(DETAIL);

    expect(text).toMatch(
      /^What you get to do in this role:\n\n- Building Partner Practices/,
    );
    expect(text).toContain(
      '\n\nTo be successful in this role you have:\n\n- Experience in leveraging',
    );
    expect(text).toContain('\n\nWork Personas\n\nWe approach our distributed');
    expect(text).not.toContain('AI control tower');
  });

  it('is empty without sections', () => {
    expect(smartRecruitersDetailText({})).toBe('');
    expect(smartRecruitersDetailText(null)).toBe('');
  });
});

describe('SmartRecruitersProvider', () => {
  let provider: SmartRecruitersProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;
  let answers: Record<string, unknown>;

  /** The paths of the detail requests made so far. */
  function detailRequests(): string[] {
    return mockGet.mock.calls
      .map(([path]) => path as string)
      .filter((path) => /\/postings\/[^/]+$/.test(path));
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
    originalEnv = { ...process.env };
    delete process.env.SMARTRECRUITERS_FEED_TTL_MS;
    delete process.env.SMARTRECRUITERS_MAX_DETAILS;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.SMARTRECRUITERS_MIN_INTERVAL_MS = '0';
    mockWarn.mockClear();
    mockDebug.mockClear();

    answers = {
      [POSTINGS]: REMOTE_PAGE,
      [CANVA]: EMPTY_PAGE,
      ...Object.fromEntries(
        [US_DIRECTOR, GB_SALES, ES_ARCHITECT].map((id) => [
          `${POSTINGS}/${id}`,
          detailOf(id),
        ]),
      ),
    };
    mockGet = jest.fn((path: string) => {
      const answer = answers[path];
      if (answer instanceof Promise) {
        return answer;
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

    provider = new SmartRecruitersProvider(COLD_INDEX);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe('configuration', () => {
    it('warns at construction when ATS_COMPANIES.smartrecruiters lists no company', () => {
      const lists = ATS_COMPANIES as unknown as Record<string, unknown>;
      const listed = lists.smartrecruiters;
      lists.smartrecruiters = [];
      try {
        new SmartRecruitersProvider(COLD_INDEX);
      } finally {
        lists.smartrecruiters = listed;
      }

      expect(mockWarn).toHaveBeenCalledWith(
        'SmartRecruiters: ATS_COMPANIES.smartrecruiters lists no company; its searches find nothing',
      );
    });

    it('does not warn with companies listed', () => {
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('declares its source, terms, filters and query-log freshness', () => {
      expect(provider.source).toBe('smartrecruiters');
      expect(
        (provider as { attributionName?: string }).attributionName,
      ).toBeUndefined();
      expect(provider.syndicationAllowed).toBe(false);
      expect(provider.supportedSearchFilters).toEqual(['country', 'remote']);
      expect(provider.queryLogTtlMs).toBe(SMARTRECRUITERS_QUERY_LOG_TTL_MS);
      expect(SMARTRECRUITERS_QUERY_LOG_TTL_MS).toBe(60 * 60 * 1000);
    });

    it('calls the public posting API', () => {
      expect(axios.create).toHaveBeenCalledWith(
        expect.objectContaining({
          baseURL: 'https://api.smartrecruiters.com',
        }),
      );
    });

    it('has no single-job endpoint', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
    });

    it('answers from the board index once the site is warm, reading no board', async () => {
      const indexed = { listings: [], hasMore: true };
      const searchPage = jest.fn().mockResolvedValue(indexed);
      provider = new SmartRecruitersProvider({
        searchPage,
      } as unknown as BoardIndexSearchService);

      await expect(
        provider.searchPage({ query: 'engineer' }, { page: 2 }),
      ).resolves.toBe(indexed);
      expect(searchPage).toHaveBeenCalledWith(
        'smartrecruiters',
        { query: 'engineer' },
        { page: 2 },
      );
      expect(mockGet).not.toHaveBeenCalled();
      expect(provider.paging).toEqual({ pageSize: 60, maxPages: 3 });
    });
  });

  describe('postings lists', () => {
    it('reads the remote postings of each company, 100 a page', async () => {
      await provider.search({ query: 'partnerships' });

      expect(mockGet).toHaveBeenCalledWith(
        POSTINGS,
        expect.objectContaining({
          params: { locationType: 'REMOTE', limit: '100', offset: '0' },
        }),
      );
      expect(mockGet).toHaveBeenCalledWith(
        CANVA,
        expect.objectContaining({
          params: { locationType: 'REMOTE', limit: '100', offset: '0' },
        }),
      );
    });

    it('reads later pages while pages are full, at most 5', async () => {
      const page = (offset: number, count: number, totalFound: number) => ({
        offset,
        limit: 100,
        totalFound,
        content: Array.from({ length: count }, (_, n) => ({
          ...REMOTE_PAGE.content[0],
          id: `p${offset + n}`,
        })),
      });
      mockGet.mockImplementation(
        (path: string, config: { params: { offset: string } }) => {
          const offset = Number(config.params.offset);
          if (path === POSTINGS) {
            return Promise.resolve({ data: page(offset, 100, 900) });
          }
          if (path === CANVA) {
            return Promise.resolve({
              data: page(offset, offset < 200 ? 100 : 50, 250),
            });
          }
          return Promise.resolve({ data: detailOf('any') });
        },
      );

      await provider.search({ query: 'nothing matches this' });

      const offsets = (path: string) =>
        mockGet.mock.calls
          .filter(([called]) => called === path)
          .map(
            ([, config]) =>
              (config as { params: { offset: string } }).params.offset,
          );
      expect(offsets(POSTINGS)).toEqual(['0', '100', '200', '300', '400']);
      expect(offsets(CANVA)).toEqual(['0', '100', '200']);
      expect(mockDebug).toHaveBeenCalledWith(
        'SmartRecruiters company "ServiceNow": 500 of 900 remote postings read',
      );
    });

    it(`keeps lists ${DEFAULT_SMARTRECRUITERS_FEED_TTL_MS / 3_600_000} hours, or SMARTRECRUITERS_FEED_TTL_MS`, async () => {
      const listRequests = () =>
        mockGet.mock.calls.filter(([path]) => path === POSTINGS).length;
      await provider.search({ query: 'armis' });
      await provider.search({ query: 'armis' });
      expect(listRequests()).toBe(1);

      jest.setSystemTime(T0 + DEFAULT_SMARTRECRUITERS_FEED_TTL_MS + 1);
      await provider.search({ query: 'armis' });
      expect(listRequests()).toBe(2);

      process.env.SMARTRECRUITERS_FEED_TTL_MS = '60000';
      provider = new SmartRecruitersProvider(COLD_INDEX);
      await provider.search({ query: 'armis' });
      jest.setSystemTime(T0 + DEFAULT_SMARTRECRUITERS_FEED_TTL_MS + 60_002);
      await provider.search({ query: 'armis' });
      expect(listRequests()).toBe(4);
    });

    it('skips a company that answers 404 for a day, logging it', async () => {
      answers[CANVA] = axiosError(404);

      const found = await provider.search({ query: 'armis' });
      await provider.search({ query: 'armis' });

      expect(found).toHaveLength(2);
      expect(
        mockGet.mock.calls.filter(([path]) => path === CANVA),
      ).toHaveLength(1);
      expect(mockWarn).toHaveBeenCalledWith(
        'SmartRecruiters: feed "Canva" not found (HTTP 404); skipped until 2026-10-15T12:00:00.000Z',
      );
    });

    it('warns once per feed TTL about a company without remote postings (unknown or empty)', async () => {
      const emptyWarnings = () =>
        mockWarn.mock.calls.filter(([line]) =>
          String(line).includes('no remote postings'),
        );

      await provider.search({ query: 'armis' });
      await provider.search({ query: 'armis' });
      expect(emptyWarnings()).toEqual([
        [
          'SmartRecruiters company "Canva": no remote postings (unknown or empty); read again after 2026-10-14T18:00:00.000Z',
        ],
      ]);

      jest.setSystemTime(T0 + DEFAULT_SMARTRECRUITERS_FEED_TTL_MS);
      await provider.search({ query: 'armis' });
      await jest.advanceTimersByTimeAsync(0);
      expect(emptyWarnings()).toHaveLength(2);
    });

    it('counts a page of unexpected shape as failed', async () => {
      answers[CANVA] = { message: 'nope' };

      expect(await provider.search({ query: 'armis' })).toHaveLength(2);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining(
          'SmartRecruiters: feed "Canva" failed to load (SmartRecruiters company "Canva" returned unexpected response structure)',
        ),
      );
    });
  });

  describe('details', () => {
    it('completes a match from its detail', async () => {
      const [job] = await provider.search({ query: 'partnerships' });

      expect(job).toEqual({
        id: US_DIRECTOR,
        title: 'Sr Director, Build Partnerships',
        company: 'ServiceNow',
        description: smartRecruitersDetailText(DETAIL),
        url: `https://jobs.smartrecruiters.com/ServiceNow/${US_DIRECTOR}-posting`,
        location: 'Remote: United States',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['US'],
        employmentType: 'FULLTIME',
        postedDate: new Date('2026-10-14T20:41:54.931Z'),
        source: 'smartrecruiters',
      });
      expect(detailRequests()).toEqual([`${POSTINGS}/${US_DIRECTOR}`]);
    });

    it(`keeps details ${SMARTRECRUITERS_DETAIL_TTL_MS / 3_600_000} hours`, async () => {
      await provider.search({ query: 'partnerships' });
      await provider.search({ query: 'partnerships' });
      expect(detailRequests()).toHaveLength(1);

      jest.setSystemTime(T0 + SMARTRECRUITERS_DETAIL_TTL_MS + 1);
      await provider.search({ query: 'partnerships' });
      expect(detailRequests()).toHaveLength(2);
    });

    it('reads at most SMARTRECRUITERS_MAX_DETAILS details, the newest matches', async () => {
      process.env.SMARTRECRUITERS_MAX_DETAILS = '1';
      provider = new SmartRecruitersProvider(COLD_INDEX);

      const found = await provider.search({ query: 'armis' });

      expect(found.map((l) => l.id)).toEqual([GB_SALES]);
      expect(detailRequests()).toEqual([`${POSTINGS}/${GB_SALES}`]);
      expect(mockDebug).toHaveBeenCalledWith(
        'SmartRecruiters "armis": 1 matches over the cap of 1 details, 0 details not loaded yet and 0 failed; left out',
      );
    });

    it.each([
      ['failed', axiosError(404)],
      [
        'has no posting URL',
        { ...detailOf(GB_SALES), postingUrl: 'javascript:void(0)' },
      ],
    ])(
      'leaves out a match whose detail %s, answering the others',
      async (_label, detail) => {
        answers[`${POSTINGS}/${GB_SALES}`] = detail;

        const found = await provider.search({ query: 'armis' });

        expect(found.map((l) => l.id)).toEqual([ES_ARCHITECT]);
        expect(mockDebug).toHaveBeenCalledWith(
          'SmartRecruiters "armis": 0 matches over the cap of 20 details, 0 details not loaded yet and 1 failed; left out',
        );
      },
    );

    it('logs a failed detail once at warn while the failure is remembered', async () => {
      answers[`${POSTINGS}/${GB_SALES}`] = axiosError(404);
      answers[`${POSTINGS}/${ES_ARCHITECT}`] = {
        ...detailOf(ES_ARCHITECT),
        postingUrl: 'javascript:void(0)',
      };
      answers[`${POSTINGS}/${US_DIRECTOR}`] = detailOf(US_DIRECTOR);
      const detailWarnings = () =>
        mockWarn.mock.calls
          .map(([line]) => String(line))
          .filter((line) => line.startsWith('SmartRecruiters: posting'));

      await provider.search({ query: 'armis' }).catch(() => undefined);
      await provider.search({ query: 'armis' }).catch(() => undefined);

      expect(detailWarnings()).toEqual([
        `SmartRecruiters: posting ${POSTINGS}/${GB_SALES} not found (HTTP 404); left out until 2026-10-15T12:00:00.000Z`,
        `SmartRecruiters: posting ${POSTINGS}/${ES_ARCHITECT} detail failed to load (SmartRecruiters posting ${POSTINGS}/${ES_ARCHITECT} has no posting URL); next try after 2026-10-14T12:10:00.000Z`,
      ]);
      // The HTTP client leaves the expected 404 to the provider.
      expect(
        mockWarn.mock.calls.filter(([line]) =>
          String(line).includes('HTTP 404:'),
        ),
      ).toEqual([]);
    });

    it('fails as timeout, not as no jobs, when every matched detail failed', async () => {
      answers[`${POSTINGS}/${GB_SALES}`] = axiosError(404);
      answers[`${POSTINGS}/${ES_ARCHITECT}`] = {
        ...detailOf(ES_ARCHITECT),
        postingUrl: 'javascript:void(0)',
      };

      const error = await provider
        .search({ query: 'armis' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(JobProviderError);
      expect(error).toMatchObject({
        provider: 'smartrecruiters',
        kind: 'timeout',
        message:
          'SmartRecruiters: no posting detail loaded in time (0 still loading, 2 failed)',
      });
    });

    it('fails as timeout when no matched detail is loaded by the deadline, keeping it for the next search', async () => {
      let answer: (value: { data: unknown }) => void = () => undefined;
      answers[`${POSTINGS}/${US_DIRECTOR}`] = new Promise((resolve) => {
        answer = resolve;
      });

      const pending = provider
        .search({ query: 'partnerships' }, { deadline: T0 + 2_000 })
        .catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(1_000);

      expect(await pending).toMatchObject({
        kind: 'timeout',
        message:
          'SmartRecruiters: no posting detail loaded in time (1 still loading, 0 failed)',
      });
      answer({ data: detailOf(US_DIRECTOR) });
      const [job] = await provider.search({ query: 'partnerships' });
      expect(job.id).toBe(US_DIRECTOR);
      expect(detailRequests()).toHaveLength(1);
    });

    it('fails as timeout when one matched detail is still loading and the other failed', async () => {
      answers[`${POSTINGS}/${GB_SALES}`] = new Promise(() => undefined);
      answers[`${POSTINGS}/${ES_ARCHITECT}`] = axiosError(404);

      const pending = provider
        .search({ query: 'armis' }, { deadline: T0 + 2_000 })
        .catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(1_000);

      expect(await pending).toMatchObject({
        kind: 'timeout',
        message:
          'SmartRecruiters: no posting detail loaded in time (1 still loading, 1 failed)',
      });
    });

    it('answers the loaded details while another is still loading', async () => {
      answers[`${POSTINGS}/${GB_SALES}`] = new Promise(() => undefined);

      const pending = provider.search(
        { query: 'armis' },
        { deadline: T0 + 2_000 },
      );
      await jest.advanceTimersByTimeAsync(1_000);

      expect((await pending).map((l) => l.id)).toEqual([ES_ARCHITECT]);
      expect(mockDebug).toHaveBeenCalledWith(
        'SmartRecruiters "armis": 0 matches over the cap of 20 details, 1 details not loaded yet and 0 failed; left out',
      );
    });
  });

  describe('incomplete answers', () => {
    const pageOf = (options: { deadline?: number } = {}) =>
      provider.searchPage({ query: 'armis' }, { ...options, page: 1 });

    it('answers one complete page when every match has its detail', async () => {
      expect(provider.paging).toEqual({ pageSize: 60, maxPages: 3 });
      const page = await pageOf();

      expect(page.listings.map((l) => l.id)).toEqual([GB_SALES, ES_ARCHITECT]);
      expect(page).not.toHaveProperty('incomplete');
      await expect(
        provider.searchPage({ query: 'armis' }, { page: 2 }),
      ).resolves.toEqual({ listings: [], hasMore: false });
    });

    it('is complete when a match is over the cap of details, as asking again reads the same ones', async () => {
      process.env.SMARTRECRUITERS_MAX_DETAILS = '1';
      provider = new SmartRecruitersProvider(COLD_INDEX);

      const page = await pageOf();

      expect(page.listings.map((l) => l.id)).toEqual([GB_SALES]);
      expect(page).not.toHaveProperty('incomplete');
    });

    it('answers an empty, complete page when every matched posting is gone (404)', async () => {
      answers[`${POSTINGS}/${GB_SALES}`] = axiosError(404);
      answers[`${POSTINGS}/${ES_ARCHITECT}`] = axiosError(404);

      await expect(pageOf()).resolves.toEqual({ listings: [], hasMore: false });
    });

    it('is incomplete when a detail is still loading', async () => {
      answers[`${POSTINGS}/${GB_SALES}`] = new Promise(() => undefined);

      const pending = pageOf({ deadline: T0 + 2_000 });
      await jest.advanceTimersByTimeAsync(1_000);

      expect(await pending).toMatchObject({
        listings: [expect.objectContaining({ id: ES_ARCHITECT })],
        incomplete: true,
      });
    });

    it('is incomplete when a detail failed, but not when its posting is gone (404)', async () => {
      answers[`${POSTINGS}/${GB_SALES}`] = axiosError(400);
      expect(await pageOf()).toMatchObject({ incomplete: true });

      provider = new SmartRecruitersProvider(COLD_INDEX);
      answers[`${POSTINGS}/${GB_SALES}`] = axiosError(404);
      expect(await pageOf()).not.toHaveProperty('incomplete');
    });

    it('is incomplete when a company feed failed', async () => {
      answers[CANVA] = axiosError(400);

      expect(await pageOf()).toMatchObject({
        listings: [
          expect.objectContaining({ id: GB_SALES }),
          expect.objectContaining({ id: ES_ARCHITECT }),
        ],
        incomplete: true,
      });
    });
  });

  describe('search', () => {
    it('reads who may apply from the country, unknown without one', async () => {
      answers[POSTINGS] = {
        ...REMOTE_PAGE,
        content: [
          {
            ...REMOTE_PAGE.content[0],
            location: { remote: true, fullLocation: 'Remote' },
          },
        ],
      };

      const [job] = await provider.search({ query: 'partnerships' });

      expect(job).toMatchObject({
        location: 'Remote',
        remoteScope: 'unknown',
        locationRestrictions: [],
      });
    });

    it('keeps the postings open to the country, newest first', async () => {
      const ids = async (filters?: Record<string, unknown>) =>
        (await provider.search({ query: 'armis', filters })).map((l) => l.id);

      expect(await ids()).toEqual([GB_SALES, ES_ARCHITECT]);
      expect(await ids({ remote: true })).toEqual([GB_SALES, ES_ARCHITECT]);
      expect(await ids({ country: 'ES' })).toEqual([ES_ARCHITECT]);
      expect(await ids({ country: 'AR' })).toEqual([]);
    });

    it('skips postings without an id or a name, failing a feed with none left', async () => {
      answers[POSTINGS] = {
        ...REMOTE_PAGE,
        content: [
          { ...REMOTE_PAGE.content[0], id: null },
          { ...REMOTE_PAGE.content[0], name: ' ' },
          'not a posting',
        ],
      };

      expect(await provider.search({ query: 'partnerships' })).toEqual([]);
      expect(detailRequests()).toEqual([]);
      // None of them could be read: a failed feed, not an empty company.
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining(
          'SmartRecruiters: feed "ServiceNow" failed to load (SmartRecruiters company "ServiceNow": none of its 3 postings could be read)',
        ),
      );
    });
  });
});
