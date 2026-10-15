import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import { JobProviderError } from '../../errors/job-errors';
import {
  DEFAULT_LEVER_FEED_TTL_MS,
  LEVER_QUERY_LOG_TTL_MS,
  LeverProvider,
} from './lever.provider';
import { leverPostingText } from './lever.mapping';
import { ATS_COMPANIES } from './ats-companies';
import type { BoardIndexSearchService } from '../../boards/board-index-search.service';

// Mock axios: the real Lever API is never called.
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

// Two companies instead of the real list: one on each Lever site.
jest.mock('./ats-companies', () => ({
  ...jest.requireActual('./ats-companies'),
  ATS_COMPANIES: {
    greenhouse: [],
    lever: [{ slug: 'spotify', name: 'Spotify' }, { slug: 'eu:dlocal' }],
    ashby: [],
    smartrecruiters: [],
  },
}));

type Postings = Array<Record<string, unknown>>;

/** Real `GET /v0/postings/{company}?mode=json` responses, trimmed. */
function fixture(name: string): Postings {
  return JSON.parse(
    readFileSync(join(__dirname, '..', 'fixtures', `${name}.json`), 'utf8'),
  ) as Postings;
}
const SPOTIFY = fixture('lever-spotify');
const DLOCAL = fixture('lever-dlocal');

const REMOTE_US = '4310f31c-90e1-4e8d-bdcf-dce39c145b8c';
const HYBRID_GB = '71eb64a0-ce99-4166-8462-bad3901a967c';
const REMOTE_GB = 'abcc8b41-7553-4054-b5eb-8d3e49e00e25';
const SALARIED = '068eca6c-41bd-4497-bf26-9cdd531b45fa';

const T0 = new Date('2026-10-14T12:00:00.000Z').getTime();

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(status: number): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: {
      status,
      headers: {},
      data: { ok: false, error: 'Document not found' },
    },
  });
}

/** A board index whose site is not warm: every search takes the live path. */
const COLD_INDEX = {
  searchPage: () => Promise.resolve(null),
} as unknown as BoardIndexSearchService;

describe('leverPostingText', () => {
  it('joins the description, each list and the closing text', () => {
    expect(
      leverPostingText({
        descriptionPlain: 'About the team.',
        description: '<p>Ignored: the plain text wins.</p>',
        lists: [
          { text: 'What you will do', content: '<li>Build</li><li>Ship</li>' },
          { text: '', content: '<li>Untitled</li>' },
          null,
        ],
        additionalPlain: '',
        additional: '<div>We offer <b>everything</b>.</div>',
      }),
    ).toBe(
      'About the team.\n\nWhat you will do\n- Build\n- Ship\n\n- Untitled\n\nWe offer everything.',
    );
  });

  it('reads the description HTML when the plain text is empty', () => {
    expect(
      leverPostingText({ descriptionPlain: '', description: '<p>Hello</p>' }),
    ).toBe('Hello');
  });
});

describe('LeverProvider', () => {
  let provider: LeverProvider;
  let globalGet: jest.Mock;
  let euGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;
  let companies: Record<string, unknown>;

  /** A get mock that answers from `companies` by path. */
  function answering(): jest.Mock {
    return jest.fn((path: string) => {
      const answer = companies[path];
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve({ data: answer });
    });
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
    originalEnv = { ...process.env };
    delete process.env.LEVER_FEED_TTL_MS;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.LEVER_MIN_INTERVAL_MS = '0';
    mockWarn.mockClear();
    mockDebug.mockClear();

    companies = {
      '/v0/postings/spotify': SPOTIFY,
      '/v0/postings/dlocal': DLOCAL,
    };
    globalGet = answering();
    euGet = answering();
    (axios.create as jest.Mock).mockImplementation(
      (config: { baseURL: string }) => ({
        get: config.baseURL.includes('.eu.') ? euGet : globalGet,
      }),
    );
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new LeverProvider(COLD_INDEX);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  /** Every listing of both companies, found by a word added to every title. */
  async function allListings() {
    const tagged = (postings: Postings): Postings =>
      postings.map((posting) => ({
        ...posting,
        text: `${String(posting.text)} zz`,
      }));
    companies['/v0/postings/spotify'] = tagged(SPOTIFY);
    companies['/v0/postings/dlocal'] = tagged(DLOCAL);
    return provider.search({ query: 'zz' });
  }

  describe('configuration', () => {
    it('warns at construction when ATS_COMPANIES.lever lists no company', () => {
      const lists = ATS_COMPANIES as unknown as Record<string, unknown>;
      const listed = lists.lever;
      lists.lever = [];
      try {
        new LeverProvider(COLD_INDEX);
      } finally {
        lists.lever = listed;
      }

      expect(mockWarn).toHaveBeenCalledWith(
        'Lever: ATS_COMPANIES.lever lists no company; its searches find nothing',
      );
    });

    it('does not warn with companies listed', () => {
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('declares its source, terms, filters and query-log freshness', () => {
      expect(provider.source).toBe('lever');
      expect(
        (provider as { attributionName?: string }).attributionName,
      ).toBeUndefined();
      expect(provider.syndicationAllowed).toBe(false);
      expect(provider.supportedSearchFilters).toEqual(['country', 'remote']);
      expect(provider.queryLogTtlMs).toBe(LEVER_QUERY_LOG_TTL_MS);
      expect(LEVER_QUERY_LOG_TTL_MS).toBe(60 * 60 * 1000);
    });

    it('has a client for the global site and one for the EU site', () => {
      expect(axios.create).toHaveBeenCalledWith(
        expect.objectContaining({ baseURL: 'https://api.lever.co' }),
      );
      expect(axios.create).toHaveBeenCalledWith(
        expect.objectContaining({ baseURL: 'https://api.eu.lever.co' }),
      );
    });

    it('has no single-job endpoint', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
    });

    it('answers from the board index once the site is warm, reading no board', async () => {
      const indexed = { listings: [], hasMore: true };
      const searchPage = jest.fn().mockResolvedValue(indexed);
      provider = new LeverProvider({
        searchPage,
      } as unknown as BoardIndexSearchService);

      await expect(
        provider.searchPage({ query: 'engineer' }, { page: 2 }),
      ).resolves.toBe(indexed);
      expect(searchPage).toHaveBeenCalledWith(
        'lever',
        { query: 'engineer' },
        { page: 2 },
      );
      expect(globalGet).not.toHaveBeenCalled();
      expect(euGet).not.toHaveBeenCalled();
      expect(provider.paging).toEqual({ pageSize: 60, maxPages: 3 });
    });
  });

  describe('company requests', () => {
    it('reads each company once, an eu: one on the EU site', async () => {
      await provider.search({ query: 'engineer' });

      expect(globalGet).toHaveBeenCalledTimes(1);
      expect(globalGet).toHaveBeenCalledWith(
        '/v0/postings/spotify',
        expect.objectContaining({ params: { mode: 'json' } }),
      );
      expect(euGet).toHaveBeenCalledTimes(1);
      expect(euGet).toHaveBeenCalledWith(
        '/v0/postings/dlocal',
        expect.objectContaining({ params: { mode: 'json' } }),
      );
    });

    it(`keeps postings ${DEFAULT_LEVER_FEED_TTL_MS / 3_600_000} hours, or LEVER_FEED_TTL_MS`, async () => {
      await provider.search({ query: 'engineer' });
      await provider.search({ query: 'manager' });
      expect(globalGet).toHaveBeenCalledTimes(1);

      jest.setSystemTime(T0 + DEFAULT_LEVER_FEED_TTL_MS + 1);
      await provider.search({ query: 'engineer' });
      expect(globalGet).toHaveBeenCalledTimes(2);

      process.env.LEVER_FEED_TTL_MS = '60000';
      provider = new LeverProvider(COLD_INDEX);
      await provider.search({ query: 'engineer' });
      jest.setSystemTime(T0 + DEFAULT_LEVER_FEED_TTL_MS + 60_002);
      await provider.search({ query: 'engineer' });
      expect(globalGet).toHaveBeenCalledTimes(4);
    });

    it('skips a company that answers 404 for a day, logging it', async () => {
      companies['/v0/postings/dlocal'] = axiosError(404);

      const found = await provider.search({ query: 'platform' });
      await provider.search({ query: 'platform' });

      expect(found).toHaveLength(2);
      expect(euGet).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledWith(
        'Lever: feed "eu:dlocal" not found (HTTP 404); skipped until 2026-10-15T12:00:00.000Z',
      );
      // The HTTP client leaves the expected 404 to the feed search.
      expect(mockWarn).toHaveBeenCalledTimes(1);
    });

    it('counts a company none of whose postings can be read as failed', async () => {
      companies['/v0/postings/spotify'] = [{ id: 'x' }, { text: 'No id' }];

      const found = await provider.search({ query: 'specialist' });

      expect(found.map((l) => l.id)).toEqual([SALARIED]);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining(
          'Lever: feed "spotify" failed to load (Lever company "spotify": none of its 2 postings could be read)',
        ),
      );
    });

    it('counts a response that is not a list as failed', async () => {
      companies['/v0/postings/spotify'] = { ok: true };

      const found = await provider.search({ query: 'specialist' });

      expect(found.map((l) => l.id)).toEqual([SALARIED]);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining(
          'Lever: feed "spotify" failed to load (Lever company "spotify" returned unexpected response structure)',
        ),
      );
    });

    it('fails as http when every company failed', async () => {
      companies['/v0/postings/spotify'] = axiosError(404);
      companies['/v0/postings/dlocal'] = axiosError(404);

      await expect(provider.search({ query: 'engineer' })).rejects.toThrow(
        JobProviderError,
      );
    });
  });

  describe('mapping', () => {
    it('maps a remote posting restricted to its country', async () => {
      const job = (await allListings()).find((l) => l.id === REMOTE_US);

      expect(job).toEqual({
        id: REMOTE_US,
        title: 'Associate – Audiobook Licensing & Author Partnerships zz',
        company: 'Spotify',
        description: expect.stringMatching(
          /^The Audiobooks Mission is a team[\s\S]*\n\nWhat You'll Do\n- Identify and evaluate audiobook catalogs[\s\S]*\n\nWho You Are\n- You have 3\+ years[\s\S]*\n\nThe United States base range for this position is/,
        ),
        url: 'https://jobs.lever.co/spotify/4310f31c-90e1-4e8d-bdcf-dce39c145b8c',
        location: 'Remote: United States',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['US'],
        country: undefined,
        employmentType: undefined,
        salaryMin: undefined,
        salaryMax: undefined,
        salaryPeriod: undefined,
        salaryCurrency: undefined,
        postedDate: new Date(1783608935950),
        source: 'lever',
      });
    });

    it('maps a hybrid posting as in its country, its description from HTML', async () => {
      const job = (await allListings()).find((l) => l.id === HYBRID_GB);

      expect(job).toMatchObject({
        location: 'London',
        isRemote: false,
        country: 'GB',
      });
      expect(job?.remoteScope).toBeUndefined();
      expect(job?.description).toMatch(/^The Platform team creates/);
    });

    it('reads the codes of a remote posting from its country and locations', async () => {
      const job = (await allListings()).find((l) => l.id === REMOTE_GB);

      expect(job).toMatchObject({
        location: 'Remote: United Kingdom',
        remoteScope: 'restricted',
        locationRestrictions: ['GB'],
      });
    });

    it('maps the commitment, an annual salary, and names an unnamed company by its slug', async () => {
      const job = (await allListings()).find((l) => l.id === SALARIED);

      expect(job).toMatchObject({
        company: 'dlocal',
        location: 'Mosta',
        country: 'MT',
        employmentType: 'FULLTIME',
        salaryMin: 33000,
        salaryMax: 42000,
        salaryPeriod: 'year',
        salaryCurrency: 'EUR',
      });
    });

    it('annualizes a salary by its interval, and drops one of unknown interval', async () => {
      companies['/v0/postings/dlocal'] = [
        {
          ...DLOCAL[0],
          id: 'monthly',
          salaryRange: {
            currency: 'usd',
            interval: 'per-month-salary',
            min: 3000,
            max: 4000,
          },
        },
        {
          ...DLOCAL[0],
          id: 'one-time',
          salaryRange: {
            currency: 'USD',
            interval: 'one-time',
            min: 3000,
            max: 4000,
          },
        },
      ];

      const found = await provider.search({ query: 'specialist' });

      expect(found.find((l) => l.id === 'monthly')).toMatchObject({
        salaryMin: 36000,
        salaryMax: 48000,
        salaryPeriod: 'month',
        salaryCurrency: 'USD',
      });
      expect(found.find((l) => l.id === 'one-time')).toMatchObject({
        salaryMin: undefined,
        salaryMax: undefined,
        salaryCurrency: undefined,
      });
    });

    it('is worldwide when a remote posting says so', async () => {
      companies['/v0/postings/dlocal'] = [
        {
          ...DLOCAL[0],
          workplaceType: 'remote',
          categories: { allLocations: ['Remote - Worldwide'] },
        },
      ];

      const [job] = await provider.search({ query: 'specialist' });

      expect(job).toMatchObject({
        isRemote: true,
        remoteScope: 'worldwide',
        location: 'Remote, worldwide',
      });
    });

    it('skips postings without an id, a title or a usable URL', async () => {
      companies['/v0/postings/dlocal'] = [
        { ...DLOCAL[0], id: '' },
        { ...DLOCAL[0], text: null },
        { ...DLOCAL[0], hostedUrl: 'data:text/html,hi' },
        'not a posting',
      ];

      expect(await provider.search({ query: 'specialist' })).toEqual([]);
    });
  });

  describe('search', () => {
    it('keeps matching titles, newest first, with the country and remote filters', async () => {
      expect(
        (await provider.search({ query: 'platform' })).map((l) => l.id),
      ).toEqual([HYBRID_GB, REMOTE_GB]);
      expect(
        (
          await provider.search({
            query: 'platform',
            filters: { remote: true },
          })
        ).map((l) => l.id),
      ).toEqual([REMOTE_GB]);
      expect(
        await provider.search({
          query: 'platform',
          filters: { country: 'US' },
        }),
      ).toEqual([]);
      expect(
        (
          await provider.search({
            query: 'audiobook',
            filters: { country: 'US' },
          })
        ).map((l) => l.id),
      ).toEqual([REMOTE_US]);
    });
  });
});
